"""Store-scoped owner account management."""
from datetime import datetime, timezone
import re
import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.security import current_user, require_owner, require_csrf, hash_password
from app.services.classification import product_season

router = APIRouter(prefix="/api/admin")


class UserDetails(BaseModel):
    first_name: str = Field(min_length=1, max_length=50)
    last_name: str = Field(min_length=1, max_length=50)
    email: str = Field(min_length=3, max_length=100)
    role: Literal["owner", "clerk"]


class UpdateUser(UserDetails):
    active: bool


def migrate(connection):
    connection.execute(text("""
        CREATE TABLE IF NOT EXISTS inventory_policy (
            store_id INTEGER PRIMARY KEY, low_threshold INTEGER NOT NULL,
            slow_days INTEGER NOT NULL, overstock_days INTEGER NOT NULL,
            expiry_alert_days INTEGER NOT NULL DEFAULT 7
        )
    """))
    if "expiry_alert_days" not in {column["name"] for column in inspect(connection).get_columns("inventory_policy")}:
        connection.execute(text("ALTER TABLE inventory_policy ADD COLUMN expiry_alert_days INTEGER NOT NULL DEFAULT 7"))
    connection.execute(text("""
        CREATE TABLE IF NOT EXISTS account_control (
            user_id INTEGER PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0,
            must_change INTEGER NOT NULL DEFAULT 0
        )
    """))
    connection.execute(text("""
        CREATE TABLE IF NOT EXISTS account_action (
            id INTEGER PRIMARY KEY, store_id INTEGER NOT NULL, actor_id INTEGER NOT NULL,
            target_id INTEGER NOT NULL, action VARCHAR(32) NOT NULL, occurred_at VARCHAR(32) NOT NULL
        )
    """))


def values(payload):
    first, last, email = payload.first_name.strip(), payload.last_name.strip(), payload.email.strip().lower()
    if not first or not last or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        raise HTTPException(422, "Enter a first name, last name, and valid email.")
    return dict(first=first, last=last, email=email, role=payload.role)


def locked_owner(request, db):
    require_csrf(request)
    owner = current_user(request, db)
    require_owner(owner)
    # Serialize changes for this store before checking the remaining owners.
    db.execute(text("UPDATE store SET store_name=store_name WHERE store_id=:s"), {"s": owner["store_id"]})
    owner = current_user(request, db)
    require_owner(owner)
    return owner


def audit(db, owner, user_id, action):
    db.execute(text("""
        INSERT INTO account_action (store_id, actor_id, target_id, action, occurred_at)
        VALUES (:s, :a, :u, :action, :at)
    """), {"s": owner["store_id"], "a": owner["users_id"], "u": user_id,
           "action": action, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")})


def commit(db):
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(409, "That email is already registered.") from error


def target(db, owner, user_id, removing_owner=False):
    row = db.execute(text("""
        SELECT u.users_role, c.cre_status
        FROM users u JOIN credential c ON c.users_id=u.users_id
        WHERE u.store_id=:s AND u.users_id=:u
    """), {"s": owner["store_id"], "u": user_id}).mappings().first()
    if not row:
        raise HTTPException(404, "Account not found.")
    if removing_owner and row["users_role"] == "owner" and row["cre_status"]:
        count = db.execute(text("""
            SELECT COUNT(*) FROM users u JOIN credential c ON c.users_id=u.users_id
            WHERE u.store_id=:s AND u.users_role='owner' AND c.cre_status=1
        """), {"s": owner["store_id"]}).scalar_one()
        if count <= 1:
            raise HTTPException(409, "Keep at least one active Owner.")


def revoke(db, user_id, require_change=False):
    db.execute(text("INSERT OR IGNORE INTO account_control (user_id) VALUES (:u)"), {"u": user_id})
    db.execute(text("""
        UPDATE account_control SET revision=revision+1, must_change=MAX(must_change,:m) WHERE user_id=:u
    """), {"u": user_id, "m": int(require_change)})


@router.post("/users", status_code=201)
def create_account(payload: UserDetails, request: Request, db: Session = Depends(get_db)):
    owner = locked_owner(request, db)
    data = values(payload)
    data.update(s=owner["store_id"], actor=owner["users_id"])
    password = secrets.token_urlsafe(18)
    try:
        user_id = db.execute(text("""
            INSERT INTO users (store_id, users_fname, users_lname, users_role, barangay_id)
            VALUES (:s,:first,:last,:role,(SELECT barangay_id FROM users WHERE users_id=:actor))
        """), data).lastrowid
        db.execute(text("""
            INSERT INTO credential (users_id, cre_username, cre_password, cre_status)
            VALUES (:u,:email,:password,1)
        """), {"u": user_id, "email": data["email"], "password": hash_password(password)})
        revoke(db, user_id, require_change=True)
        audit(db, owner, user_id, "created")
        commit(db)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(409, "That email is already registered.") from error
    return {"user_id": user_id, "temporary_password": password}


@router.patch("/users/{user_id}")
def update_account(user_id: int, payload: UpdateUser, request: Request, db: Session = Depends(get_db)):
    owner = locked_owner(request, db)
    data = values(payload)
    data.update(u=user_id, active=int(payload.active))
    target(db, owner, user_id, removing_owner=payload.role != "owner" or not payload.active)
    try:
        db.execute(text("UPDATE users SET users_fname=:first, users_lname=:last, users_role=:role WHERE users_id=:u"), data)
        db.execute(text("UPDATE credential SET cre_username=:email, cre_status=:active WHERE users_id=:u"), data)
        revoke(db, user_id)
        audit(db, owner, user_id, "updated" if payload.active else "deactivated")
        commit(db)
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(409, "That email is already registered.") from error
    return {"updated": True}


@router.post("/users/{user_id}/reset-password")
def reset_password(user_id: int, request: Request, db: Session = Depends(get_db)):
    owner = locked_owner(request, db)
    target(db, owner, user_id)
    password = secrets.token_urlsafe(18)
    db.execute(text("UPDATE credential SET cre_password=:p WHERE users_id=:u"), {"p": hash_password(password), "u": user_id})
    revoke(db, user_id, require_change=True)
    audit(db, owner, user_id, "password_reset")
    commit(db)
    return {"temporary_password": password}


@router.delete("/users/{user_id}")
def delete_account(user_id: int, request: Request, db: Session = Depends(get_db)):
    owner = locked_owner(request, db)
    target(db, owner, user_id, removing_owner=True)
    # Remove sign-in access while preserving the actor ID on historical transactions.
    db.execute(text("DELETE FROM credential WHERE users_id=:u"), {"u": user_id})
    revoke(db, user_id)
    audit(db, owner, user_id, "deleted")
    commit(db)
    return {"deleted": True}


@router.get("/user-actions")
def account_actions(request: Request, db: Session = Depends(get_db)):
    owner = current_user(request, db)
    require_owner(owner)
    result = db.execute(text("""
        SELECT actor_id,target_id,action,occurred_at FROM account_action
        WHERE store_id=:s ORDER BY id DESC LIMIT 100
    """), {"s": owner["store_id"]})
    return [dict(row) for row in result.mappings()]


class PasswordChange(BaseModel):
    password: str = Field(min_length=12, max_length=72)



def change_password(payload: PasswordChange, request: Request, db: Session = Depends(get_db)):
    require_csrf(request)
    user = current_user(request, db)
    if not user["must_change"]:
        raise HTTPException(403, "No temporary password change is pending.")
    if len(payload.password.encode("utf-8")) > 72:
        raise HTTPException(422, "Use at most 72 bytes.")
    db.execute(text("UPDATE credential SET cre_password=:p WHERE users_id=:u"),
               {"p": hash_password(payload.password), "u": user["users_id"]})
    updated = db.execute(text("""
        UPDATE account_control SET must_change=0, revision=revision+1
        WHERE user_id=:u AND revision=:revision AND must_change=1
    """), {"u": user["users_id"], "revision": user["revision"]})
    if updated.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "Sign in again to change the password.")
    db.commit()
    request.session.clear()
    return {"next": "/login"}


class InventoryPolicy(BaseModel):
    low_threshold: int = Field(ge=0, le=1000000)
    slow_days: int = Field(default=28, ge=1, le=365)
    overstock_days: int = Field(default=90, ge=1, le=3650)
    expiry_alert_days: int = Field(default=7, ge=1, le=30)


def inventory_policy(db, store_id):
    row = db.execute(text("""
        SELECT low_threshold,slow_days,overstock_days,expiry_alert_days FROM inventory_policy WHERE store_id=:s
    """), {"s":store_id}).mappings().first()
    return dict(row) if row else {"low_threshold": 0, "slow_days": 28, "overstock_days": 90, "expiry_alert_days": 7}


@router.put("/inventory-policy")
def update_inventory_policy(payload: InventoryPolicy, request: Request, db: Session = Depends(get_db)):
    owner = locked_owner(request, db)
    policy = payload.model_dump()
    if "expiry_alert_days" not in payload.model_fields_set:
        policy["expiry_alert_days"] = inventory_policy(db, owner["store_id"])["expiry_alert_days"]
    fields = ("low_threshold", "slow_days", "overstock_days", "expiry_alert_days")
    if db.get_bind().dialect.name in {"mysql", "mariadb"}:
        updates = " ON DUPLICATE KEY UPDATE " + ", ".join(f"{key}=VALUES({key})" for key in fields)
    else:
        updates = " ON CONFLICT(store_id) DO UPDATE SET " + ", ".join(f"{key}=excluded.{key}" for key in fields)
    db.execute(text("""
        INSERT INTO inventory_policy (store_id,low_threshold,slow_days,overstock_days,expiry_alert_days)
        VALUES (:s,:low_threshold,:slow_days,:overstock_days,:expiry_alert_days)
    """ + updates), dict(policy, s=owner["store_id"]))
    db.commit()
    return policy


def inventory_actions(db, store_id):
    from datetime import timedelta

    settings = inventory_policy(db, store_id)
    today = datetime.now(timezone.utc).date()
    slow_before = (today-timedelta(days=settings["slow_days"])).isoformat()
    rows = db.execute(text("""
        SELECT p.product_id,p.product_name,p.product_quantity,p.reorder_level,p.product_date_added,
            p.season_start_month,p.season_end_month,
            (SELECT COALESCE(SUM(s.sale_quantity),0) FROM sales s
                WHERE s.store_id=p.store_id AND s.product_id=p.product_id AND s.sale_date>=:sales_start) AS sold,
            (SELECT MAX(s.sale_date) FROM sales s
                WHERE s.store_id=p.store_id AND s.product_id=p.product_id AND s.sale_quantity>0
                AND s.sale_date < :sales_end) AS last_sale
        FROM product p WHERE p.store_id=:store ORDER BY p.product_name
    """), {"store":store_id,"sales_start":(today-timedelta(days=28)).isoformat(),
            "sales_end":(today+timedelta(days=1)).isoformat()}).mappings()
    actions = []
    for row in rows:
        stock = int(row["product_quantity"] or 0)
        limit = int(row["reorder_level"] or settings["low_threshold"])
        sold = int(row["sold"] or 0)
        tags, recommendations = [], []
        if stock <= limit:
            tags.append("out_of_stock" if stock <= 0 else "low_stock")
            recommendations.append(f"Reorder {max(1, limit - stock + 1)} units.")
        if stock > 0 and sold > 0 and stock * 28 > sold * settings["overstock_days"]:
            tags.append("overstock")
            recommendations.append("Reduce purchasing until stock comes down.")
        last_sale = str(row["last_sale"] or "")[:10]
        tracked_since = str(row["product_date_added"] or "")[:10]
        activity_since = max(last_sale, tracked_since)
        season = product_season(row["season_start_month"], row["season_end_month"], today.month)
        if stock > 0 and activity_since and activity_since <= slow_before and season != "off_season":
            tags.append("slow_moving")
            recommendations.append("Review demand before reordering.")
        if sold >= max(stock, 28):
            tags.append("fast_moving")
            recommendations.append("Check stock more frequently.")
        if tags:
            actions.append({"product_id":row["product_id"],"name":row["product_name"],"stock":stock,
                            "threshold":limit,"tags":tags,"recommendations":recommendations,
                            "last_sale":last_sale or None})
    return actions


def inventory_summary(request: Request, db: Session = Depends(get_db)):
    user = current_user(request, db)
    return {"policy": inventory_policy(db, user["store_id"]), "actions":inventory_actions(db,user["store_id"])}


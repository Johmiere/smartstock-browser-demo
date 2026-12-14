from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class RegisterRequest(BaseModel):
    first_name: str = Field(min_length=1, max_length=50)
    middle_name: str = Field(default="", max_length=50)
    suffix_name: str = Field(default="", max_length=20)
    last_name: str = Field(min_length=1, max_length=50)
    email: str = Field(min_length=3, max_length=100)
    password: str = Field(min_length=6, max_length=128)
    confirm_password: str
    barangay_id: int = Field(gt=0)
    store_option: Literal["existing", "new"]
    store_id: int | None = None
    custom_store_name: str | None = Field(default=None, max_length=50)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=100)
    password: str = Field(min_length=1, max_length=128)
    expected_role: Literal["owner", "clerk"] | None = None


class ProductPlanning(BaseModel):
    is_perishable: bool = False
    default_shelf_life_days: int | None = Field(default=None, ge=1, le=3650)
    projected_price: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    unit_cost: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)
    season_start_month: int | None = Field(default=None, ge=1, le=12)
    season_end_month: int | None = Field(default=None, ge=1, le=12)

    @model_validator(mode="after")
    def validate_season_months(self) -> ProductPlanning:
        if (self.season_start_month is None) != (self.season_end_month is None):
            raise ValueError("Choose both season months or leave both blank for a general product.")
        return self


class BatchExpiry(BaseModel):
    no_expiry: bool = False
    expiry_date: date | None = None
    manufacturing_date: date | None = None
    shelf_life_days: int | None = Field(default=None, ge=1, le=3650)

    @model_validator(mode="after")
    def calculate_expiry(self) -> BatchExpiry:
        if self.no_expiry and any(value is not None for value in (
            self.expiry_date, self.manufacturing_date, self.shelf_life_days,
        )):
            raise ValueError("Choose No expiry or enter expiry information.")
        if self.manufacturing_date is None and self.shelf_life_days is None:
            return self
        if self.expiry_date is not None:
            raise ValueError("Enter the expiry date or use manufacturing date and shelf life.")
        if self.manufacturing_date is None or self.shelf_life_days is None:
            raise ValueError("Enter both manufacturing date and shelf life.")
        today = datetime.now(timezone(timedelta(hours=8))).date()
        if self.manufacturing_date > today:
            raise ValueError("Manufacturing date cannot be in the future.")
        calculated = self.manufacturing_date + timedelta(days=self.shelf_life_days)
        if calculated < today:
            raise ValueError("Calculated expiry cannot be before today.")
        self.expiry_date = calculated
        return self


class ProductCreate(ProductPlanning, BatchExpiry):
    product_name: str = Field(min_length=1, max_length=100)
    product_barcode: str = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9_-]{3,50}$")
    product_quantity: int = Field(ge=0, le=1000000)
    category: str = Field(default="Other", max_length=40)
    unit: str = Field(default="pieces", max_length=30)
    price: float = Field(default=0, ge=0, le=99999999.99, allow_inf_nan=False)
    reorder_level: int = Field(default=0, ge=0)
    supplier_lead_time_days: int = Field(default=0, ge=0, le=365)
    safety_stock_units: int = Field(default=0, ge=0)


class ProductMaintenance(ProductPlanning):
    reorder_paused: bool = False
    reorder_level: int | None = Field(default=None, ge=0, le=1_000_000)
    price: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)

    @model_validator(mode="after")
    def validate_update(self) -> ProductMaintenance:
        fields = self.model_fields_set
        if not fields:
            raise ValueError("Enter a product setting to update.")
        if "reorder_level" in fields and self.reorder_level is None:
            raise ValueError("Enter a reorder level, or use 0 to turn it off.")
        if "price" in fields and self.price is None:
            raise ValueError("Enter the current selling price.")
        if ("season_start_month" in fields) != ("season_end_month" in fields):
            raise ValueError("Provide both season months to change the seasonal window.")
        return self


RemovalReason = Literal["sold_outside_pos", "expired", "damaged", "spoiled", "missing", "count_correction"]


class StockAdjustment(BatchExpiry):
    removal_reason: RemovalReason | None = None
    action: Literal["increase", "decrease"]
    quantity: int = Field(gt=0, le=1000000)
    notes: str = Field(default="", max_length=180)

    price: Decimal | None = Field(default=None, ge=0, max_digits=10, decimal_places=2)


class SaleLine(BaseModel):
    product_id: int | None = Field(default=None, gt=0)
    barcode: str | None = Field(default=None, min_length=3, max_length=50)
    quantity: int = Field(gt=0, le=10000)


SaleType = Literal["general", "seasonal"]


class CheckoutRequest(BaseModel):
    items: list[SaleLine] = Field(min_length=1, max_length=100)
    discount_type: Literal["none", "pwd", "senior"] = "none"
    discount_reference: str = Field(default="", max_length=40)
    checkout_id: UUID | None = None
    vat_exempt: bool = False
    payment_method: Literal["cash", "gcash", "maya", "bank_transfer", "card", "other"] | None = None


class AssistantRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)
    mode: Literal["store", "guide"] = "store"
    product_id: int | None = Field(default=None, gt=0)


class CsvImportResult(BaseModel):
    model_config = ConfigDict(extra="allow")

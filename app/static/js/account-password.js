document.getElementById("account-password").addEventListener("submit", async event => {
  event.preventDefault();
  const status = document.getElementById("account-password-status");
  const button = event.submitter;
  button.disabled = true;
  try {
    const tokenResponse = await fetch("/api/auth/csrf");
    if (!tokenResponse.ok) throw new Error("Sign in again to continue.");
    const token = await tokenResponse.json();
    const response = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: {"Content-Type":"application/json", "X-CSRF-Token":token.csrf_token},
      body: JSON.stringify({password:document.getElementById("new-password").value}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "Check the password requirements.");
    location.assign(result.next);
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
});

"use client";

import { useState } from "react";
import ProfileFields, { type ProfileValues } from "@/components/ProfileFields";

const EMPTY: ProfileValues = { name: "", address: "", city: "Bengaluru", diet: "veg", allergens: [], budget: 500 };

export default function LoginPage() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState<ProfileValues>(EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function post(url: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        window.location.href = "/";
        return;
      }
      const data = await res.json().catch(() => null);
      setError(data?.error?.message ?? "Something went wrong.");
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "login") post("/api/auth/login", { email, password });
    else post("/api/auth/signup", { email, password, ...profile });
  }

  return (
    <main className="auth">
      <div className="card auth-card">
        <div className="brand">
          <span className="logo">T</span>
          <div>
            <strong>Twiggy Genie</strong>
            <small>Order food by chatting</small>
          </div>
        </div>

        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={mode === "login"} onClick={() => setMode("login")}>
            Log in
          </button>
          <button role="tab" aria-selected={mode === "signup"} onClick={() => setMode("signup")}>
            Sign up
          </button>
        </div>

        <form onSubmit={submit} className="form">
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </label>
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={mode === "signup" ? 8 : 1}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
            />
          </label>
          {mode === "signup" && <ProfileFields value={profile} onChange={setProfile} />}
          {error && <p className="error">{error}</p>}
          <button type="submit" className="primary" disabled={busy}>
            {mode === "login" ? "Log in" : "Create account"}
          </button>
        </form>

        <div className="divider">or</div>
        <button className="secondary" disabled={busy} onClick={() => post("/api/auth/guest", {})}>
          Try it now as a guest
        </button>
        <p className="muted center">A guest gets a private vegetarian profile in Bengaluru. You can change it later.</p>
      </div>
    </main>
  );
}

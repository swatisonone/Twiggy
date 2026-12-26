"use client";

import { useState } from "react";
import ProfileFields, { type ProfileValues } from "./ProfileFields";

export default function ProfileEditor({ email, initial }: { email: string; initial: ProfileValues }) {
  const [profile, setProfile] = useState(initial);
  const [note, setNote] = useState("");
  const [token, setToken] = useState("");
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setNote("");
    const res = await fetch("/api/me", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(profile),
    });
    const data = await res.json().catch(() => null);
    setNote(res.ok ? "Saved." : (data?.error?.message ?? "Could not save."));
  }

  async function createToken() {
    const res = await fetch("/api/auth/token", { method: "POST" });
    if (res.ok) setToken((await res.json()).token);
  }

  const config = JSON.stringify(
    { mcpServers: { twiggy: { type: "http", url: `${origin}/mcp`, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  );

  return (
    <main className="auth">
      <div className="card auth-card wide">
        <a href="/" className="link">
          ← Back to Genie
        </a>
        <h1>Your profile</h1>
        <p className="muted">{email}</p>
        <form onSubmit={save} className="form">
          <ProfileFields value={profile} onChange={setProfile} />
          <button type="submit" className="primary">
            Save profile
          </button>
          {note && <p className="muted">{note}</p>}
        </form>

        <h2>Connect an AI assistant (MCP)</h2>
        <p className="muted">
          Twiggy&apos;s tools are served at <code>{origin}/mcp</code> (Streamable HTTP). Each token acts as you: your
          diet, allergens, cart and orders.
        </p>
        {!token ? (
          <button className="secondary" onClick={createToken}>
            Create an MCP token
          </button>
        ) : (
          <>
            <p className="warning">Copy this now. It is shown only once and works for 30 days.</p>
            <pre className="token">{token}</pre>
            <p className="muted">Config for Claude Desktop, Cursor or another MCP client:</p>
            <pre className="token">{config}</pre>
          </>
        )}
      </div>
    </main>
  );
}

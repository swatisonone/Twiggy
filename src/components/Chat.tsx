"use client";

// The Genie screen: chat on the left, live cart and order tracking on the right.
// It talks to POST /api/chat, which streams one JSON event per line.

import { useCallback, useEffect, useRef, useState } from "react";

type ToolStep = { id: string; name: string; input: unknown; ok?: boolean; output?: unknown; ms?: number };
type Option = { dish_id: string; name: string; restaurant: string; price: number; rating: number; eta_minutes: number };
type ChatMessage =
  | { role: "user"; text: string }
  | { role: "genie"; text: string; tools: ToolStep[]; options: Option[]; stats?: Stats; error?: string }
  | { role: "status"; text: string };
type Stats = { model: string; tool_calls: number; latency_ms: number; cost_usd: number };

type Cart = {
  restaurant: { id: string; name: string } | null;
  items: { dish_id: string; name: string; price: number; quantity: number; line_total: number }[];
  total: number;
  eta_minutes: number | null;
  warnings: string[];
};
type Order = {
  order_id: string;
  status: string;
  restaurant: { name: string };
  total: number;
  minutes_remaining: number;
  eta_minutes: number;
};
type Profile = { name: string; city: string; diet: string; allergens: string[]; budget: number };

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
const LABEL: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
const CART_TOOLS = new Set(["add_to_cart", "update_cart", "clear_cart", "view_cart"]);
const SUGGESTIONS = [
  "What should I eat right now?",
  "Order something spicy under ₹300 that arrives in 30 minutes",
  "A light lunch, not too spicy",
  "Chicken biryani for two",
  "A dessert under ₹150",
];

/** "search_restaurants(min_spice: 4, max_price: 300)" */
function callLabel(step: ToolStep): string {
  const input = (step.input ?? {}) as Record<string, unknown>;
  const args = Object.entries(input)
    .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(", ");
  return `${step.name}(${args})`;
}

export default function Chat({ profile, moment }: { profile: Profile; moment: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const conversationId = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const tracker = useRef<EventSource | null>(null);

  // Voice (bonus): the browser's own speech recognition and speech synthesis. Nothing is sent
  // to a speech service by our server and no extra key is needed. A spoken message goes through
  // exactly the same send() as a typed one, so every rule (preview, then yes) still applies.
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const recognition = useRef<any>(null); // the active SpeechRecognition, if the mic is on
  const speakRef = useRef(false); // same value as speakReplies, readable inside callbacks
  const handsFree = useRef(false); // after Genie finishes speaking, listen again
  const busyRef = useRef(false);
  const replyText = useRef(""); // text of the reply being streamed, to read aloud at the end

  const refreshCart = useCallback(async () => {
    const res = await fetch("/api/cart");
    if (res.ok) setCart(await res.json());
  }, []);

  useEffect(() => {
    refreshCart();
    return () => tracker.current?.close();
  }, [refreshCart]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    const w = window as any;
    setVoiceSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition) && "speechSynthesis" in window);
    return () => {
      recognition.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  /** Reads a reply aloud. In hands-free mode the mic opens again when the speech ends. */
  function speak(text: string) {
    const readable = text
      .replace(/₹\s?(\d[\d,]*\d|\d)/g, "$1 rupees")
      .replace(/×/g, " ")
      .replace(/[*_#`]/g, "");
    const utterance = new SpeechSynthesisUtterance(readable);
    utterance.lang = "en-IN";
    utterance.rate = 1.05;
    utterance.onend = () => {
      if (handsFree.current) listen();
    };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  /** Opens the mic for one utterance, shows the words as they are heard, and sends them when the user stops. */
  function listen() {
    const w = window as any;
    const Recognition = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Recognition || busyRef.current || recognition.current) return;
    window.speechSynthesis.cancel(); // the user speaking interrupts Genie
    const r = new Recognition();
    r.lang = "en-IN"; // Indian English; also copes with Hinglish and Indian dish names
    r.interimResults = true;
    r.continuous = false;
    let heard = "";
    r.onresult = (e: any) => {
      heard = Array.from(e.results as ArrayLike<any>, (result) => result[0].transcript).join("");
      setInput(heard);
    };
    r.onerror = () => {
      handsFree.current = false; // no speech, or the mic was refused: stop the loop
    };
    r.onend = () => {
      recognition.current = null;
      setListening(false);
      if (heard.trim()) send(heard);
      else handsFree.current = false;
    };
    recognition.current = r;
    setListening(true);
    r.start();
  }

  function toggleMic() {
    if (listening) {
      handsFree.current = false;
      recognition.current?.abort();
      return;
    }
    // Speaking to Genie turns spoken replies on and starts a hands-free conversation.
    handsFree.current = true;
    speakRef.current = true;
    setSpeakReplies(true);
    listen();
  }

  function toggleSpeaker() {
    const on = !speakReplies;
    speakRef.current = on;
    setSpeakReplies(on);
    if (!on) {
      handsFree.current = false;
      window.speechSynthesis.cancel();
    }
  }

  /** Live order tracking: the server pushes a message every time the status changes. */
  function trackOrder(orderId: string) {
    tracker.current?.close();
    const source = new EventSource(`/api/orders/${orderId}/events`);
    tracker.current = source;
    source.onmessage = (e) => {
      const o: Order = JSON.parse(e.data);
      setOrder(o);
      setMessages((m) => [...m, { role: "status", text: `Order ${o.order_id}: ${LABEL[o.status] ?? o.status}` }]);
      if (o.status === "DELIVERED" || o.status === "CANCELLED") source.close();
    };
    source.onerror = () => source.close();
  }

  /** Applies one streamed event to the last (Genie) message. */
  function applyEvent(event: any) {
    if (event.type === "tool_result") {
      if (event.ok && CART_TOOLS.has(event.name)) setCart(event.output);
      if (event.ok && event.name === "place_order") {
        setOrder(event.output);
        trackOrder(event.output.order_id);
        refreshCart();
      }
      if (event.ok && event.name === "cancel_order") setOrder(event.output);
    }
    if (event.type === "done") conversationId.current = event.conversation_id;
    if (event.type === "text") replyText.current += event.delta;
    if (event.type === "error") replyText.current = event.message;

    setMessages((all) => {
      const last = all[all.length - 1];
      if (!last || last.role !== "genie") return all;
      const next = { ...last, tools: [...last.tools] };
      if (event.type === "text") next.text += event.delta;
      if (event.type === "tool_call") next.tools.push({ id: event.id, name: event.name, input: event.input });
      if (event.type === "tool_result") {
        const i = next.tools.findIndex((t) => t.id === event.id);
        if (i >= 0) next.tools[i] = { ...next.tools[i], ok: event.ok, output: event.output, ms: event.ms };
      }
      if (event.type === "options") next.options = event.options;
      if (event.type === "done") next.stats = event.stats;
      if (event.type === "error") next.error = event.message;
      return [...all.slice(0, -1), next];
    });
  }

  /** Sends a message to Genie. `shown` is what the chat bubble displays when it differs (an option card hides the dish id). */
  async function send(text: string, shown = text) {
    const message = text.trim();
    if (!message || busyRef.current) return;
    setInput("");
    setBusy(true);
    busyRef.current = true;
    replyText.current = "";
    window.speechSynthesis?.cancel();
    setMessages((m) => [...m, { role: "user", text: shown.trim() }, { role: "genie", text: "", tools: [], options: [] }]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message, conversation_id: conversationId.current }),
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => null);
        applyEvent({ type: "error", message: body?.error?.message ?? "The request failed." });
        return;
      }
      // Read the stream line by line; each line is one JSON event.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline);
          buffer = buffer.slice(newline + 1);
          if (line.trim()) applyEvent(JSON.parse(line));
        }
      }
    } catch {
      applyEvent({ type: "error", message: "Connection lost. Please try again." });
    } finally {
      setBusy(false);
      busyRef.current = false;
      refreshCart();
      if (speakRef.current && replyText.current.trim()) speak(replyText.current);
    }
  }

  function newChat() {
    conversationId.current = null;
    setMessages([]);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const stepIndex = order ? STEPS.indexOf(order.status) : -1;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">T</span>
          <div>
            <strong>Twiggy Genie</strong>
            <small>Order food by chatting</small>
          </div>
        </div>
        <div className="who">
          <span className="chip" title="Genie uses the time of day and the weather in your city for suggestions">
            {moment}
          </span>
          <span className="chip">{profile.city}</span>
          <span className={`chip diet-${profile.diet}`}>{profile.diet}</span>
          {profile.allergens.map((a) => (
            <span key={a} className="chip warn">
              no {a.replace("_", " ")}
            </span>
          ))}
          <span className="chip">budget ₹{profile.budget}</span>
          <a href="/profile" className="link">
            Profile
          </a>
          <button className="link" onClick={logout}>
            Log out
          </button>
        </div>
      </header>

      <main className="layout">
        <section className="chat" aria-label="Chat with Genie">
          <div className="messages">
            {messages.length === 0 && (
              <div className="empty">
                <h1>What would you like to eat{profile.name && profile.name !== "Guest" ? `, ${profile.name}` : ""}?</h1>
                <p>
                  Genie searches Twiggy, respects your diet and allergens, shows you the cart, and only orders after
                  you say yes.
                </p>
                <div className="suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => send(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => {
              if (m.role === "user") {
                return (
                  <div key={i} className="msg user">
                    {m.text}
                  </div>
                );
              }
              if (m.role === "status") {
                return (
                  <div key={i} className="status">
                    {m.text}
                  </div>
                );
              }
              const thinking = busy && i === messages.length - 1 && !m.text;
              return (
                <div key={i} className="msg genie">
                  {thinking && <div className="thinking">{m.tools.length ? "Working..." : "Thinking..."}</div>}
                  {m.text && <div className="text">{m.text}</div>}
                  {m.options.length > 0 && (
                    <div className="options" aria-label="Options to choose from">
                      {m.options.map((o) => (
                        <button
                          key={o.dish_id}
                          className="option"
                          disabled={busy || i !== messages.length - 1}
                          onClick={() => send(`I'll take the ${o.name} from ${o.restaurant} (${o.dish_id})`, `I'll take the ${o.name} from ${o.restaurant}`)}
                        >
                          <span className="option-name">{o.name}</span>
                          <span className="option-price">₹{o.price}</span>
                          <span className="option-meta">
                            {o.restaurant} · ★ {o.rating} · {o.eta_minutes} min
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  {m.error && <div className="error">{m.error}</div>}
                  {/* The tool calls stay available, folded away behind the stats line. */}
                  {m.tools.length > 0 && (
                    <details className="steps-used">
                      <summary>
                        {m.tools.length} tool call{m.tools.length === 1 ? "" : "s"}
                        {m.stats && ` · ${(m.stats.latency_ms / 1000).toFixed(1)} s · $${m.stats.cost_usd.toFixed(4)}`}
                      </summary>
                      <ul className="trace" aria-label="Tool calls">
                        {m.tools.map((t) => (
                          <li key={t.id}>
                            <details>
                              <summary>
                                <span className={`dot ${t.ok === undefined ? "run" : t.ok ? "ok" : "bad"}`} />
                                <code>{callLabel(t)}</code>
                                {t.ms !== undefined && <em>{t.ms} ms</em>}
                              </summary>
                              <pre>{JSON.stringify(t.output ?? "running...", null, 2)}</pre>
                            </details>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {m.tools.length === 0 && m.stats && (
                    <div className="stats">
                      {(m.stats.latency_ms / 1000).toFixed(1)} s · ${m.stats.cost_usd.toFixed(4)}
                    </div>
                  )}
                </div>
              );
            })}
            <div ref={bottom} />
          </div>

          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              handsFree.current = false; // typing ends the hands-free loop
              recognition.current?.abort();
              send(input);
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={listening ? "Listening..." : busy ? "Genie is working..." : "Ask Genie for food..."}
              aria-label="Message"
              maxLength={2000}
              autoFocus
            />
            {voiceSupported && (
              <>
                <button
                  type="button"
                  className={`icon ${listening ? "live" : ""}`}
                  onClick={toggleMic}
                  disabled={busy}
                  aria-pressed={listening}
                  aria-label={listening ? "Stop listening" : "Speak to Genie"}
                  title={listening ? "Stop listening" : "Speak to Genie"}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V22h2v-3.08A7 7 0 0 0 19 12h-2Z" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`icon ${speakReplies ? "on" : ""}`}
                  onClick={toggleSpeaker}
                  aria-pressed={speakReplies}
                  aria-label={speakReplies ? "Turn spoken replies off" : "Turn spoken replies on"}
                  title={speakReplies ? "Spoken replies are on" : "Spoken replies are off"}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path fill="currentColor" d="M4 9v6h4l5 4V5L8 9H4Z" />
                    {speakReplies && <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />}
                  </svg>
                </button>
              </>
            )}
            <button type="submit" disabled={busy || !input.trim()}>
              Send
            </button>
            {messages.length > 0 && (
              <button type="button" className="ghost" onClick={newChat} disabled={busy}>
                New chat
              </button>
            )}
          </form>
        </section>

        <aside className="side">
          <div className="card">
            <h2>Your cart</h2>
            {!cart || cart.items.length === 0 ? (
              <p className="muted">Empty. Ask Genie to add something.</p>
            ) : (
              <>
                <p className="from">{cart.restaurant?.name}</p>
                <ul className="lines">
                  {cart.items.map((it) => (
                    <li key={it.dish_id}>
                      <span>
                        {it.quantity} × {it.name}
                      </span>
                      <span>₹{it.line_total}</span>
                    </li>
                  ))}
                </ul>
                <div className="total">
                  <span>Total</span>
                  <strong>₹{cart.total}</strong>
                </div>
                {cart.eta_minutes !== null && <p className="muted">Arrives in about {cart.eta_minutes} min</p>}
                {cart.warnings.map((w) => (
                  <p key={w} className="warning">
                    {w}
                  </p>
                ))}
              </>
            )}
          </div>

          {order && (
            <div className="card">
              <h2>Order {order.order_id}</h2>
              <p className="from">
                {order.restaurant.name} · ₹{order.total}
              </p>
              {order.status === "CANCELLED" ? (
                <p className="warning">Cancelled</p>
              ) : (
                <>
                  <ol className="steps">
                    {STEPS.map((s, i) => (
                      <li key={s} className={i < stepIndex ? "past" : i === stepIndex ? "now" : ""}>
                        {LABEL[s]}
                      </li>
                    ))}
                  </ol>
                  <p className="muted">
                    {order.status === "DELIVERED" ? "Enjoy your meal!" : `About ${order.minutes_remaining} min to go`}
                  </p>
                </>
              )}
            </div>
          )}

          <div className="card small">
            <h2>Use Twiggy from any AI assistant</h2>
            <p className="muted">
              The same tools Genie uses are served over MCP at <code>/mcp</code>. Create a token on the{" "}
              <a href="/profile">Profile</a> page and add Twiggy to Claude Desktop, Cursor or MCP Inspector.
            </p>
          </div>
        </aside>
      </main>
    </div>
  );
}

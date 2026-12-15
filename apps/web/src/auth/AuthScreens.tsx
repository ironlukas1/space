import { motion } from "motion/react";
import { useState, type FormEvent, type ReactNode } from "react";
import { LiquidGlass } from "../glass/LiquidGlass";
import { api } from "../lib/api";

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="fixed inset-0 flex items-center justify-center">
      <motion.div initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 200, damping: 24 }}>
        <LiquidGlass radius={30} bezel={30} refraction={1} frost={2.4} chroma={0.15} shadow={0.6} tint={[0.04, 0.05, 0.1, 0.32]} className="w-[380px] p-8">
          <div className="relative flex flex-col items-center">
            <img src="/favicon.svg" alt="" className="mb-4 h-14 w-14 drop-shadow-[0_6px_20px_rgb(120_130_255/.5)]" />
            <h1 className="text-[24px] font-semibold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1 text-center text-[13px] text-ink-dim">{subtitle}</p>}
            <div className="mt-6 w-full">{children}</div>
          </div>
        </LiquidGlass>
      </motion.div>
    </div>
  );
}

function Field(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className="mb-3 h-11 w-full rounded-xl bg-white/[0.08] px-4 text-[14px] shadow-[inset_0_1px_0_rgb(255_255_255/.06)] outline-none ring-accent/60 placeholder:text-ink-faint focus:ring-2"
    />
  );
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      disabled={busy}
      className="mt-1 h-11 w-full rounded-xl bg-white text-[14px] font-semibold text-black transition hover:bg-white/90 disabled:opacity-60"
    >
      {busy ? "…" : children}
    </button>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? <p className="mt-3 text-center text-[13px] text-bad">{error}</p> : null;
}

export function Login({ name, onDone }: { name: string | null; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/login", { password, code });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setCode("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={name ? `Welcome back, ${name}` : "Welcome back"} subtitle="Log in to space">
      <form onSubmit={submit}>
        <Field type="password" autoFocus autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Field
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="6-digit code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        />
        <Submit busy={busy}>Log in</Submit>
        <ErrorLine error={error} />
      </form>
    </Card>
  );
}

export function Setup({ onDone }: { onDone: () => void }) {
  const token = new URLSearchParams(location.search).get("setup") ?? "";
  const [step, setStep] = useState<"account" | "totp">("account");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [totp, setTotp] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!token)
    return (
      <Card title="space is not set up" subtitle="Open the setup link printed in the space container log (docker logs space).">
        <></>
      </Card>
    );

  const next = async (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 10) return setError("Use at least 10 characters.");
    if (password !== confirm) return setError("Passwords don't match.");
    setBusy(true);
    setError(null);
    try {
      setTotp(await api.post<{ secret: string; qr: string }>("/auth/setup/begin", { token, name }));
      setStep("totp");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const finish = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/setup/finish", { token, name, password, code });
      history.replaceState(null, "", "/");
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (step === "account")
    return (
      <Card title="Welcome to space" subtitle="Create your account. You'll add an authenticator code next.">
        <form onSubmit={next}>
          <Field placeholder="Your name" value={name} onChange={(e) => setName(e.target.value)} />
          <Field type="password" autoComplete="new-password" placeholder="Password (10+ characters)" value={password} onChange={(e) => setPassword(e.target.value)} />
          <Field type="password" autoComplete="new-password" placeholder="Repeat password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <Submit busy={busy}>Continue</Submit>
          <ErrorLine error={error} />
        </form>
      </Card>
    );

  return (
    <Card title="Two-factor login" subtitle="Scan this with your authenticator app, then enter the code it shows.">
      <form onSubmit={finish}>
        <div className="mx-auto mb-3 w-[184px] overflow-hidden rounded-2xl bg-white p-2" dangerouslySetInnerHTML={{ __html: totp!.qr }} />
        <p className="mb-4 text-center font-mono text-[11px] break-all text-ink-faint select-text">{totp!.secret}</p>
        <Field inputMode="numeric" autoFocus placeholder="6-digit code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
        <Submit busy={busy}>Finish setup</Submit>
        <ErrorLine error={error} />
      </form>
    </Card>
  );
}

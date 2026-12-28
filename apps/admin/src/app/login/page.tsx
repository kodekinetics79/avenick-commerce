"use client";

import { useRef, useState, type FormEvent } from "react";
import { signInWithCredentials } from "@avenick/auth/client";
import { useTranslations } from "next-intl";
import { safeReturnTo } from "@avenick/auth/safe-redirect";
import { useSearchParams } from "next/navigation";
import { Eye, EyeOff, FileSearch2, Landmark, ShieldCheck, Store } from "lucide-react";
import { Button, Input, PortalAccessShell } from "@avenick/ui";
import { platformName } from "@avenick/utils/portal-config";

export default function AdminLoginPage() {
  const t = useTranslations("adminLogin");
  const messageForError = (code: string | null | undefined) => !code ? "" : t(code === "rate_limited" ? "rateLimited" : "invalidCredentials");
  const searchParams = useSearchParams();
  const urlError = searchParams.get("code") ?? searchParams.get("error");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(messageForError(urlError));
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const brand = platformName();

  async function handleLogin(event: FormEvent) {
    event.preventDefault();
    if (loading) return;

    const trimmedEmail = email.trim();
    const nextErrors = {
      ...(!trimmedEmail
        ? { email: t("emailRequired") }
        : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)
          ? { email: t("emailInvalid") }
          : {}),
      ...(!password ? { password: t("passwordRequired") } : {}),
    };
    setFieldErrors(nextErrors);
    if (nextErrors.email || nextErrors.password) {
      (nextErrors.email ? emailRef : passwordRef).current?.focus();
      return;
    }

    setLoading(true);
    setError("");
    const callbackUrl = safeReturnTo(searchParams.get("callbackUrl"), "/dashboard");
    try {
      const result = await signInWithCredentials(trimmedEmail, password, callbackUrl);
      if (!result.ok) {
        setError(messageForError(result.code ?? result.error));
        setPassword("");
        setLoading(false);
        passwordRef.current?.focus();
      } else {
        window.location.assign(callbackUrl);
      }
    } catch {
      setError(t("connectionError"));
      setLoading(false);
    }
  }

  const capabilities = [
    {
      icon: <Store className="h-4 w-4" />,
      title: t("marketplaceTitle"),
      body: t("marketplaceBody"),
    },
    {
      icon: <ShieldCheck className="h-4 w-4" />,
      title: t("sellerTitle"),
      body: t("sellerBody"),
    },
    {
      icon: <Landmark className="h-4 w-4" />,
      title: t("settlementTitle"),
      body: t("settlementBody"),
    },
    {
      icon: <FileSearch2 className="h-4 w-4" />,
      title: t("auditTitle"),
      body: t("auditBody"),
    },
  ];

  return (
    <PortalAccessShell
      brand={brand}
      portalName={t("portalName", { brand })}
      title={t("title")}
      description={t("description")}
      capabilities={capabilities}
      accessTitle={t("accessTitle")}
      accessDescription={t("accessDescription")}
      provenance={t("provenance")}
    >
      <form onSubmit={handleLogin} className="space-y-4" aria-label={t("formLabel")} noValidate>
        <Input
          ref={emailRef}
          id="login-email"
          label={t("email")}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          value={email}
          error={fieldErrors.email}
          onChange={(event) => {
            setEmail(event.target.value);
            if (fieldErrors.email) setFieldErrors((current) => ({ ...current, email: undefined }));
          }}
          required
        />
        <Input
          ref={passwordRef}
          id="login-password"
          label={t("password")}
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          value={password}
          error={fieldErrors.password}
          onChange={(event) => {
            setPassword(event.target.value);
            if (fieldErrors.password)
              setFieldErrors((current) => ({ ...current, password: undefined }));
          }}
          required
          endIcon={
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? t("hidePassword") : t("showPassword")}
              aria-pressed={showPassword}
              className="u-focus grid h-10 w-10 cursor-pointer place-items-center rounded-nested text-ink-3 hover:bg-ink-1/[0.06] hover:text-ink-1"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          }
        />
        {error && (
          <p className="u-ui text-danger-ink" role="alert">
            {error}
          </p>
        )}
        <Button
          type="submit"
          size="lg"
          className="w-full bg-ink-1 text-ink-inv [--key-edge:var(--ink-edge)] hover:bg-ink-1/90 active:bg-ink-1/90"
          loading={loading}
        >
          {t("submit")}
        </Button>
      </form>
    </PortalAccessShell>
  );
}

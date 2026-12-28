"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Building2, Check, UserRound } from "lucide-react";
import { signInWithCredentials } from "@avenick/auth/client";
import { messageForSignInError } from "@avenick/auth/sign-in-messages";
import { safeReturnTo } from "@avenick/auth/safe-redirect";
import { Input, Button } from "@avenick/ui";
import { cn } from "@avenick/utils";
import { PasswordInput } from "@/components/auth/password-field";
import { FormErrorSlot } from "../auth/auth-shell";
import { identityCopy, type IdentityLocale } from "../auth/identity-copy";
import { destinationForLoginMode, loginModeForReturnTo, type LoginMode } from "./login-mode";

/**
 * The sign-in form: the only part of /login that has to run in the browser.
 *
 * The page around it is a Server Component now, so the shell, the display plate,
 * the masthead and the ledger are all rendered on the server and this island
 * carries nothing but the four controlled fields and the request.
 *
 * NOTHING ABOUT THE AUTHENTICATION PATH CHANGED. The same three imports, the
 * same order of operations, the same request, the same error mapping. In
 * particular:
 *
 *   callbackUrl is read here and validated by safeReturnTo BEFORE it is used —
 *   an unchecked callback is an open redirect, because a successful login would
 *   navigate the visitor to an attacker-chosen origin. It is read from
 *   useSearchParams in the browser, in this component, exactly as it was, so
 *   the value that is validated is the value that is navigated to. Do not move
 *   this read to the server page and hand the result down: that separates the
 *   check from the use, which is precisely the shape open-redirect bugs have.
 */
/**
 * The sign-in error, in the reader's language.
 *
 * THE PACKAGE STILL OWNS THE DECISION. The distinction that matters — throttled
 * versus wrong credentials — is made by @avenick/auth, because telling a
 * rate-limited user their password is wrong makes them retry against a budget
 * that is already exhausted and can send them to a reset they never needed. This
 * function never re-derives that; it calls the package and translates the answer.
 *
 * Round one called `messageForSignInErrorBilingual`, which returns
 * "Invalid email or password. / بيانات الدخول غير صحيحة." — both languages at
 * once, in the one place on the page a person is already frustrated. That is the
 * last slash-label on this screen and the function lives in packages/auth, which
 * this track does not own; the cross-track request is a
 * `messageForSignInError(code, locale)` overload there.
 *
 * The comparison is against the package's own output rather than a copied
 * string, so if it rewords the throttle message both sides move together. If it
 * ever changes the CODE, every outcome falls through to the generic credential
 * message — which is also the package's own fallback, and the reason it exists:
 * we never reveal whether an account exists.
 */
function localiseSignInError(
  code: string | null | undefined,
  locale: IdentityLocale,
  t: ReturnType<typeof identityCopy>["login"],
): string {
  const english = messageForSignInError(code);
  if (!english || locale === "en") return english;
  return english === messageForSignInError("rate_limited") ? t.errorThrottled : t.errorInvalid;
}

export function LoginForm({ locale }: { locale: IdentityLocale }) {
  const t = identityCopy(locale).login;
  const searchParams = useSearchParams();
  const urlError = searchParams.get("code") ?? searchParams.get("error");
  const callbackUrl = safeReturnTo(searchParams.get("callbackUrl"), "/account/orders");
  /*
   * Whether this sign-in is headed for the buyer workspace.
   *
   * Derived from the value safeReturnTo already returned rather than from the
   * raw query string, so the destination a person is TOLD about is the exact
   * path the browser will be sent to. Reading the parameter a second time to
   * write the sentence would let the two disagree — the page could promise the
   * buyer workspace and then land on /account/orders because the raw value had
   * failed validation.
   */
  const initialMode = loginModeForReturnTo(callbackUrl);
  const [mode, setMode] = useState<LoginMode>(initialMode);
  const effectiveCallbackUrl = destinationForLoginMode({
    initialMode,
    selectedMode: mode,
    initialReturnTo: callbackUrl,
  });
  const companySelected = mode === "company";
  const individualRegisterHref = `/register?callbackUrl=${encodeURIComponent(effectiveCallbackUrl)}`;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);
  const [error, setError] = useState(() => localiseSignInError(urlError, locale, t));

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await signInWithCredentials(email, password, effectiveCallbackUrl);
      if (!res.ok) {
        setError(localiseSignInError(res.code ?? res.error, locale, t));
        setLoading(false);
      } else {
        window.location.assign(effectiveCallbackUrl);
      }
    } catch {
      setError(t.genericError);
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <AccountModeChooser locale={locale} companySelected={companySelected} onChange={setMode} />

      <div className="border-t border-hairline pt-5">
        <h2 className="u-h4 text-ink-1">
          {companySelected ? t.companyFormTitle : t.individualFormTitle}
        </h2>
        <p className="u-meta mt-1 text-ink-2">
          {companySelected ? t.destinationB2B : t.individualBody}
        </p>
      </div>

      <form
        method="post"
        onSubmit={handleLogin}
        className="space-y-4"
        aria-label={companySelected ? t.companyFormTitle : t.individualFormTitle}
      >
        {/* htmlFor/id: the label was visually adjacent but not programmatically
          associated, so it was not announced. <Input label> emits both.
          The label is now ONE language — the reader's. Round one set every field
          to "Email / البريد الإلكتروني", which showed both languages to both
          audiences and is the clearest possible statement that the Arabic build
          is a setting rather than a design. */}
        <Input
          id="login-email"
          name="email"
          type="email"
          label={t.email}
          autoComplete="username"
          placeholder={t.emailPlaceholder}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <div>
          {/* A show-password toggle: sign-in is rate-limited, so a character
            mistyped on a phone keyboard costs an attempt against a budget. See
            <PasswordInput> for why the control is on the label line. */}
          <PasswordInput
            id="login-password"
            name="password"
            revealLabel={identityCopy(locale).passwordReveal.label}
            label={t.password}
            autoComplete="current-password"
            placeholder="••••••••"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <p className="mt-1.5">
            <Link
              href={`/auth/forgot-password?callbackUrl=${encodeURIComponent(effectiveCallbackUrl)}`}
              className="u-focus u-meta rounded-nested font-medium text-primary-ink hover:underline"
            >
              {t.forgot}
            </Link>
          </p>
        </div>
        <FormErrorSlot message={error} />
        <Button type="submit" disabled={!hydrated} size="lg" className="w-full" loading={loading}>
          {companySelected ? t.companySubmit : t.individualSubmit}
        </Button>

        <p className="u-meta text-center text-ink-2">
          {companySelected ? t.companyNoAccount : t.noAccount}{" "}
          <Link
            href={companySelected ? "/b2b/register" : individualRegisterHref}
            className="u-focus rounded-nested font-medium text-primary-ink hover:underline"
          >
            {companySelected ? t.companyRegister : t.register}
          </Link>
        </p>
      </form>
    </div>
  );
}

/**
 * Account intent is chosen before credentials.
 *
 * The authentication service deliberately uses one credential system for both
 * modes, but that implementation detail must not make people hunt for their
 * route. These two equal choices state the destination up front. Buttons keep
 * the already-validated deep link in memory while people compare the choices,
 * so an RFQ or checkout continuation is not destroyed by switching away and
 * back. `aria-pressed` exposes the selected route without inventing a tabpanel.
 */
function AccountModeChooser({
  locale,
  companySelected,
  onChange,
}: {
  locale: IdentityLocale;
  companySelected: boolean;
  onChange: (mode: LoginMode) => void;
}) {
  const t = identityCopy(locale).login;

  const choices = [
    {
      mode: "individual" as const,
      selected: !companySelected,
      icon: UserRound,
      title: t.individualTitle,
      body: t.individualBody,
      action: t.individualAction,
    },
    {
      mode: "company" as const,
      selected: companySelected,
      icon: Building2,
      title: t.companyTitle,
      body: t.companyBody,
      action: t.companyAction,
    },
  ] as const;

  return (
    <fieldset>
      <legend className="u-micro text-ink-3">{t.accountTypeLabel}</legend>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {choices.map((choice) => {
          const Icon = choice.icon;
          return (
            <button
              key={choice.mode}
              type="button"
              aria-pressed={choice.selected}
              aria-label={`${choice.action}. ${choice.body}`}
              onClick={() => onChange(choice.mode)}
              className={cn(
                "u-focus rounded-card group relative min-h-32 border p-4 text-start transition-colors",
                choice.selected
                  ? "border-primary bg-primary/[0.08] ring-1 ring-primary/30"
                  : "border-hairline bg-surface-1 hover:border-ink-3 hover:bg-surface-2",
              )}
            >
              <span className="flex items-start justify-between gap-3">
                <span
                  className={cn(
                    "grid h-10 w-10 shrink-0 place-items-center rounded-nested",
                    choice.selected
                      ? "bg-primary text-primary-foreground"
                      : "bg-surface-3 text-ink-2 group-hover:text-ink-1",
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                {choice.selected && (
                  <span className="u-micro inline-flex items-center gap-1 text-primary-ink">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {t.selected}
                  </span>
                )}
              </span>
              <span className="u-ui mt-3 block font-semibold text-ink-1">{choice.title}</span>
              <span className="u-meta mt-1 block text-ink-2">{choice.body}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PASSWORD_MIN_LENGTH, validateNewPassword, type PasswordErrors } from "@/lib/staff/password";
import { setPasswordWithInvite } from "@/app/actions/invite";

/** The set-password link's form: a new password, typed twice. */
export function SetPasswordForm({ token, name, email }: { token: string; name: string; email: string }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<PasswordErrors>({});
  const [formError, setFormError] = useState("");
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    const local = validateNewPassword(password, confirm);
    setErrors(local);
    if (Object.keys(local).length > 0) return;
    startTransition(async () => {
      try {
        const result = await setPasswordWithInvite({ token, password, confirm });
        if (result.ok) setDone(true);
        else if ("fieldErrors" in result) setErrors(result.fieldErrors);
        else setFormError("This link doesn't work anymore. Ask your manager for a new one.");
      } catch {
        setFormError("Couldn't save your password. Check your connection and try again.");
      }
    });
  }

  if (done) {
    return (
      <div role="status" className="space-y-4">
        <p className="flex items-center gap-2 font-semibold text-emerald-800">
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden />
          Your password is set
        </p>
        <p className="text-sm text-neutral-600">
          Sign in with <span className="font-medium text-neutral-900">{email}</span> and your new password, on the
          Staff tab.
        </p>
        <Link
          href="/login"
          className="inline-flex h-10 w-full items-center justify-center rounded-md bg-primary-700 px-4 text-sm font-medium text-white transition-colors hover:bg-primary-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div>
        <p className="font-semibold text-neutral-900">Welcome, {name}</p>
        <p className="mt-0.5 text-sm text-neutral-500">
          Choose a password for <span className="break-all text-neutral-700">{email}</span>.
        </p>
      </div>
      {/* Lets a password manager save the pair against the right account. */}
      <input type="email" name="username" value={email} autoComplete="username" readOnly hidden />
      <div>
        <Label htmlFor="new-password">New password</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={errors.password ? true : undefined}
          aria-describedby={errors.password ? "new-password-error" : "new-password-hint"}
          className={errors.password ? "border-accent" : undefined}
        />
        {errors.password ? (
          <p id="new-password-error" className="mt-1 text-xs text-accent">
            {errors.password}
          </p>
        ) : (
          <p id="new-password-hint" className="mt-1 text-xs text-neutral-500">
            At least {PASSWORD_MIN_LENGTH} characters.
          </p>
        )}
      </div>
      <div>
        <Label htmlFor="confirm-password">Type it again</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          aria-invalid={errors.confirm ? true : undefined}
          aria-describedby={errors.confirm ? "confirm-password-error" : undefined}
          className={errors.confirm ? "border-accent" : undefined}
        />
        {errors.confirm && (
          <p id="confirm-password-error" className="mt-1 text-xs text-accent">
            {errors.confirm}
          </p>
        )}
      </div>
      {formError && (
        <p role="alert" className="text-sm text-accent">
          {formError}
        </p>
      )}
      <Button type="submit" className="w-full" loading={pending}>
        Set password
      </Button>
    </form>
  );
}

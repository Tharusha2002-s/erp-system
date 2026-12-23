"use client";

import { useActionState, useEffect, useRef } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { changePassword, type ChangePasswordState } from "@/lib/auth/actions";

const FIELDS = [
  { name: "currentPassword", label: "Current password", autoComplete: "current-password" },
  { name: "newPassword", label: "New password", autoComplete: "new-password", hint: "At least 12 characters." },
  { name: "confirmPassword", label: "Confirm new password", autoComplete: "new-password" },
] as const;

export function ChangePasswordForm() {
  const [state, formAction, pending] = useActionState<ChangePasswordState, FormData>(changePassword, {});
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-4" noValidate>
      {state.error && (
        <Alert variant="destructive" role="alert">
          <AlertCircle />
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state.success && (
        <Alert role="status">
          <CheckCircle2 />
          <AlertDescription>{state.success}</AlertDescription>
        </Alert>
      )}

      {FIELDS.map((field) => {
        const error = state.fieldErrors?.[field.name]?.[0];
        const describedBy = [error && `${field.name}-error`, "hint" in field && `${field.name}-hint`]
          .filter(Boolean)
          .join(" ");
        return (
          <div key={field.name} className="flex flex-col gap-2">
            <Label htmlFor={field.name}>{field.label}</Label>
            <Input
              id={field.name}
              name={field.name}
              type="password"
              autoComplete={field.autoComplete}
              required
              maxLength={128}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy || undefined}
              className="h-10"
            />
            {"hint" in field && !error && (
              <p id={`${field.name}-hint`} className="text-xs text-muted-foreground">
                {field.hint}
              </p>
            )}
            {error && (
              <p id={`${field.name}-error`} className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
        );
      })}

      <Button type="submit" className="mt-2 h-10 self-start px-4" disabled={pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />}
        {pending ? "Saving…" : "Change password"}
      </Button>
    </form>
  );
}

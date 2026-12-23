import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";

/** Form-level error, plus a summary when individual fields are invalid. */
export function FormAlert({ error, fieldErrorCount = 0 }: { error?: string; fieldErrorCount?: number }) {
  const message = error ?? (fieldErrorCount > 0 ? `Please fix the ${fieldErrorCount === 1 ? "highlighted field" : `${fieldErrorCount} highlighted fields`}.` : null);
  if (!message) return null;
  return (
    <Alert variant="destructive" role="alert">
      <AlertCircle />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

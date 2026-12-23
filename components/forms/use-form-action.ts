"use client";

import { type FormEvent, startTransition, useActionState } from "react";

/**
 * useActionState wrapper that submits through onSubmit instead of the form's
 * `action` prop. React resets a form after an `action` prop submission, which
 * would wipe what the owner typed (and the chosen image) whenever server
 * validation fails. Submitting this way keeps every field as entered.
 */
export function useFormAction<S extends object>(action: (state: Awaited<S>, formData: FormData) => Promise<S>, initial: Awaited<S>) {
  const [state, dispatch, pending] = useActionState<S, FormData>(action, initial);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    // Include the clicked submit button (name/value), e.g. intent=draft|order.
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const formData = new FormData(event.currentTarget, submitter instanceof HTMLButtonElement && submitter.name ? submitter : null);
    startTransition(() => dispatch(formData));
  };

  return { state, pending, onSubmit };
}

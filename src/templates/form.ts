import { ValidationError } from "@elements/app";

/** What a code form of this package keeps while it is on screen. */
export interface CodeState {
  code: string;

  /** The messages under the code field. */
  errors: string[];

  /** The message for the whole form. */
  message: string;

  /** True from the submit until its answer. */
  busy: boolean;
}

export function newCodeState(): CodeState {
  return { code: "", errors: [], message: "", busy: false };
}

/**
 * Puts a thrown error on the form. A ValidationError with messages for the
 * code shows them under the field. Any other message shows over the button.
 */
export function showError(state: CodeState, err: unknown): void {
  state.busy = false;
  state.errors = [];
  state.message = "Something went wrong. Try again.";

  if (err instanceof ValidationError) {
    const messages: string[] = err.errors?.code ?? [];

    if (messages.length > 0) {
      state.errors = messages;
      state.message = "";

      return;
    }
  }

  if (err instanceof Error && err.message) {
    state.message = err.message;
  }
}

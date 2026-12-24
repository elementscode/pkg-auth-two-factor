import { ValidationError } from "@elements/app";

/**
 * What a code form of this package keeps while it is on screen. The value
 * of the code field is not here: the field is bound to `data.code` of the
 * page's data, so a test or a script fills the form by assigning to the
 * page's data, as `$.data.code = "123456"`, and the form sends `data.code`.
 */
export interface CodeState {
  /** The messages under the code field. */
  errors: string[];

  /** The message for the whole form. */
  message: string;

  /** True from the submit until its answer. */
  busy: boolean;
}

export function newCodeState(): CodeState {
  return { errors: [], message: "", busy: false };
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

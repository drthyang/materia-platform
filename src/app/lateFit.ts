/** A fit that ends after its page took other data, another model or another project: it does not land there, and the user and the Agent are told. */
import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";

/** The shell's notice bar, as a state setter: a text can join the one shown. */
export type NoticeSetter = Dispatch<SetStateAction<string | null>>;

const NOT_KEPT = "A fit that was still running was not kept: the data or the model changed before it ended.";

/**
 * `key`: what a run on this page is given, by identity. The function a render
 * returns, kept by a run that render started, says whether the page still
 * holds that key; false once the page is closed.
 */
export function useStillHere(key: readonly unknown[]): () => boolean {
  const now = useRef({ key, open: true }).current;
  now.key = key;
  useEffect(() => {
    now.open = true;
    return () => { now.open = false; };
  }, [now]);
  return () => now.open && key.length === now.key.length && key.every((x, i) => Object.is(x, now.key[i]));
}

/** Say that the run was dropped, beside a notice already shown. Returns the Agent's reason. */
export function sayNotKept(onNotice?: NoticeSetter): string {
  onNotice?.((shown) => (shown?.includes(NOT_KEPT) ? shown : [shown, NOT_KEPT].filter(Boolean).join(" ")));
  return "the parameter set changed while it ran, so its result was dropped";
}

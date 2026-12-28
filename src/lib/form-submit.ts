import type { FormEvent } from "react";

/**
 * onSubmit handler for forms whose save can be refused. With
 * `<form action={fn}>` React empties every box as soon as fn returns, so a
 * missing photo or a refused save wiped all that was typed. This keeps it;
 * the form resets itself once the save has worked.
 */
export const keepTyped = (fn: (data: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  fn(new FormData(e.currentTarget));
};

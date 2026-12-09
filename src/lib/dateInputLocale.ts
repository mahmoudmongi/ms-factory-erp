/** Native date/time pickers follow the browser locale unless the control asks
 *  for a specific one. The whole application uses dd/mm/yyyy, so every native
 *  picker is tagged en-GB (which renders day first) including controls that
 *  appear after route changes or inside modals. */
const DATE_INPUTS = 'input[type="date"],input[type="datetime-local"]';

function applyDateLocale(root: ParentNode = document) {
  root.querySelectorAll<HTMLInputElement>(DATE_INPUTS).forEach((input) => {
    if (input.getAttribute("lang") !== "en-GB") input.setAttribute("lang", "en-GB");
  });
}

export function installDateInputLocale() {
  if (typeof document === "undefined") return;
  applyDateLocale();
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      applyDateLocale();
    });
  };
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
}

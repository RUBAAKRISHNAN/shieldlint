/** The browser tab's title. React moves a <title> element into the page's head. */
export function PageTitle({ children }: { children: string }) {
  return <title>{`${children} | ShieldLint`}</title>;
}

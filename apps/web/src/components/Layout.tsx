import { useEffect, useRef } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { toggleTheme, useTheme } from "../theme.js";

export function Layout() {
  const theme = useTheme();
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const shown = useRef(pathname);

  // A new page without a reload: start at the top, and move the focus so that screen readers and
  // the Tab key don't stay behind on the old page's link.
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a href="#main" className="btn btn-primary absolute top-2 left-2 z-10 not-focus:sr-only">
        Skip to content
      </a>
      <header className="border-line border-b">
        <div className="mx-auto flex max-w-7xl items-center gap-x-6 px-4 py-3 sm:px-6">
          <Link to="/" className="mr-auto text-lg font-semibold">
            Shield<span className="squiggle">Lint</span>
          </Link>
          <nav aria-label="Main" className="flex gap-x-5 text-sm">
            {[
              ["/", "Scan"],
              ["/rules", "Rules"],
            ].map(([to, label]) => (
              <NavLink
                key={to}
                to={to!}
                end={to === "/"}
                className="text-muted hover:text-ink aria-[current=page]:text-ink py-1 aria-[current=page]:font-semibold"
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <button type="button" className="btn" onClick={toggleTheme}>
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
        </div>
      </header>
      <main
        id="main"
        ref={main}
        tabIndex={-1}
        className="mx-auto w-full max-w-7xl grow px-4 py-8 sm:px-6"
      >
        <Outlet />
      </main>
    </div>
  );
}

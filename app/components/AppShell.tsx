import type { ReactNode } from "react";
import { Link, useLocation } from "react-router";
import { colors, fonts, layout } from "../lib/theme";

type AppShellProps = {
  children: ReactNode;
};

export function AppShell({ children }: AppShellProps) {
  const { pathname, hash } = useLocation();
  const documentStyles = (
    <style>{`
      html, body {
        min-height: 100%;
        margin: 0;
        background: ${colors.bg};
        color: ${colors.ink};
        font-family: ${fonts.body};
      }
      *, *::before, *::after { box-sizing: border-box; }
    `}</style>
  );

  if (pathname === "/login") return <>{documentStyles}{children}</>;

  const homeActive = pathname === "/" && hash !== "#cook-now";
  const addActive = pathname === "/add" || pathname.startsWith("/add/");
  const cookActive = pathname === "/" && hash === "#cook-now";

  return (
    <>
      {documentStyles}
      <style>{`
        .app-header {
          position: sticky;
          top: 0;
          z-index: 20;
          height: 64px;
          border-bottom: 1px solid ${colors.line};
          background: rgba(253, 252, 248, 0.96);
          backdrop-filter: blur(12px);
        }
        .app-header-inner {
          display: flex;
          width: 100%;
          max-width: ${layout.wide}px;
          height: 100%;
          align-items: center;
          justify-content: space-between;
          gap: 24px;
          margin: 0 auto;
          padding: 0 24px;
        }
        .app-wordmark {
          color: ${colors.ink};
          font-family: ${fonts.display};
          font-size: 24px;
          font-weight: 700;
          letter-spacing: -0.045em;
          text-decoration: none;
        }
        .app-desktop-nav {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .app-nav-link {
          display: inline-flex;
          min-height: 42px;
          align-items: center;
          padding: 0 14px;
          border-radius: 999px;
          color: ${colors.muted};
          font-size: 14px;
          font-weight: 550;
          text-decoration: none;
          transition: background-color 120ms ease, color 120ms ease;
        }
        .app-nav-link:hover, .app-nav-link-active {
          background: ${colors.accentSoft};
          color: ${colors.accentDark};
        }
        .app-mobile-add, .app-mobile-tabs { display: none; }
        .app-content {
          width: 100%;
          max-width: ${layout.wide}px;
          min-height: calc(100vh - 64px);
          margin: 0 auto;
        }
        @media (max-width: 720px) {
          .app-header { height: 56px; }
          .app-header-inner { padding: 0 16px; }
          .app-wordmark { font-size: 22px; }
          .app-desktop-nav { display: none; }
          .app-mobile-add {
            display: inline-flex;
            min-height: 40px;
            align-items: center;
            padding: 0 14px;
            border-radius: 999px;
            background: ${colors.accent};
            color: #fff;
            font-size: 13px;
            font-weight: 650;
            text-decoration: none;
          }
          .app-content {
            min-height: calc(100vh - 56px);
            padding-bottom: 76px;
          }
          .app-mobile-tabs {
            position: fixed;
            right: 0;
            bottom: 0;
            left: 0;
            z-index: 30;
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            padding: 6px 8px calc(6px + env(safe-area-inset-bottom));
            border-top: 1px solid ${colors.line};
            background: rgba(255, 253, 249, 0.98);
            box-shadow: 0 -6px 24px rgba(31, 29, 26, 0.06);
          }
          .app-tab-link {
            display: flex;
            min-height: 52px;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 2px;
            border-radius: 10px;
            color: ${colors.faint};
            font-size: 12px;
            font-weight: 550;
            text-decoration: none;
          }
          .app-tab-link-active { color: ${colors.accent}; }
        }
        @media (prefers-reduced-motion: reduce) {
          .app-nav-link { transition: none; }
        }
      `}</style>
      <header className="app-header">
        <div className="app-header-inner">
          <Link className="app-wordmark" to="/" aria-label="RecipeDB home">
            RecipeDB
          </Link>
          <nav className="app-desktop-nav" aria-label="Primary navigation">
            <Link
              className={navClass(homeActive)}
              to="/"
              aria-current={homeActive ? "page" : undefined}
            >
              Home
            </Link>
            <Link
              className={navClass(addActive)}
              to="/add"
              aria-current={addActive ? "page" : undefined}
            >
              Add recipe
            </Link>
            <Link
              className={navClass(cookActive)}
              to="/#cook-now"
              aria-current={cookActive ? "location" : undefined}
            >
              Cook
            </Link>
          </nav>
          <Link className="app-mobile-add" to="/add">
            + Add
          </Link>
        </div>
      </header>
      <div className="app-content">{children}</div>
      <nav className="app-mobile-tabs" aria-label="Primary navigation">
        <TabLink to="/" active={homeActive} label="Home" icon="⌂" />
        <TabLink to="/add" active={addActive} label="Add" icon="＋" />
        <TabLink to="/#cook-now" active={cookActive} label="Cook" icon="◒" />
      </nav>
    </>
  );
}

function navClass(active: boolean): string {
  return active ? "app-nav-link app-nav-link-active" : "app-nav-link";
}

function TabLink({
  to,
  active,
  label,
  icon,
}: {
  to: string;
  active: boolean;
  label: string;
  icon: string;
}) {
  return (
    <Link
      className={active ? "app-tab-link app-tab-link-active" : "app-tab-link"}
      to={to}
      aria-current={active ? "page" : undefined}
    >
      <span aria-hidden="true" style={{ fontSize: 19, lineHeight: 1 }}>{icon}</span>
      <span>{label}</span>
    </Link>
  );
}

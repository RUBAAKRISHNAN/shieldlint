import { Link } from "react-router";
import { PageTitle } from "../components/PageTitle.js";

export function NotFoundPage() {
  return (
    <>
      <PageTitle>Page not found</PageTitle>
      <h1 className="text-3xl font-semibold tracking-tight">There is no page here</h1>
      <p className="mt-3">
        You can{" "}
        <Link to="/" className="link">
          scan some code
        </Link>{" "}
        or{" "}
        <Link to="/rules" className="link">
          read the rules
        </Link>
        .
      </p>
    </>
  );
}

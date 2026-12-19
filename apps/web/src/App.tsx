import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout.js";
import { HomePage } from "./pages/HomePage.js";
import { NotFoundPage } from "./pages/NotFoundPage.js";
import { ReportPage } from "./pages/ReportPage.js";
import { RulePage } from "./pages/RulePage.js";
import { RulesPage } from "./pages/RulesPage.js";
import { ScanProvider } from "./scanState.js";

export function App() {
  return (
    // Above the routes, so reading a rule page and coming back doesn't lose the pasted code.
    <ScanProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<HomePage />} />
          <Route path="r/:id" element={<ReportPage />} />
          <Route path="rules" element={<RulesPage />} />
          <Route path="rules/:id" element={<RulePage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </ScanProvider>
  );
}

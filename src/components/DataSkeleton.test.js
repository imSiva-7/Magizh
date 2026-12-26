import { renderToStaticMarkup } from "react-dom/server";
import DataSkeleton, { ChartSkeleton, TableSkeleton } from "./DataSkeleton";

test.each([[false, 4], [true, 5]])("table skeleton matches visible columns with actions=%s", (actions, columns) => {
  const html = renderToStaticMarkup(
    <table><tbody><TableSkeleton actions={actions} label="Loading customers" /></tbody></table>
  );
  const rows = html.match(/<tr.*?<\/tr>/g);
  expect(rows).toHaveLength(5);
  for (const row of rows) expect(row.match(/<td>/g)).toHaveLength(columns);
  expect(html.match(/role="status"/g)).toHaveLength(1);
  expect(html).toContain("Loading customers");
});

test("shared loaders announce their label and decorative charts stay silent", () => {
  const html = renderToStaticMarkup(<><DataSkeleton label="Loading orders" /><ChartSkeleton /></>);
  expect(html.match(/role="status"/g)).toHaveLength(1);
  expect(html).toContain("Loading orders");
  expect(renderToStaticMarkup(<ChartSkeleton label="Preparing your overview" />)).toContain("Preparing your overview");
});

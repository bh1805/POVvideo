import { NextResponse, type NextRequest } from "next/server";
import {
  buildDatasetSpecJson,
  buildDatasetSpecMarkdown,
  fetchPublicShowcaseSnapshot,
} from "@/lib/showcase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const format = request.nextUrl.searchParams.get("format")?.toLowerCase() ?? "json";

  if (format !== "json" && format !== "md") {
    return NextResponse.json(
      { error: "format query parameter must be 'json' or 'md'" },
      { status: 400 },
    );
  }

  try {
    const snapshot = await fetchPublicShowcaseSnapshot();

    if (format === "md") {
      const markdown = buildDatasetSpecMarkdown(snapshot);
      return new NextResponse(markdown, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": 'attachment; filename="pov-robotics-dataset-spec.md"',
          "Cache-Control": "no-store",
        },
      });
    }

    const spec = buildDatasetSpecJson(snapshot);
    return new NextResponse(JSON.stringify(spec, null, 2) + "\n", {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="pov-robotics-dataset-spec.json"',
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to generate dataset specification";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

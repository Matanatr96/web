import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { isAdmin } from "@/lib/auth";
import { getServiceClient, getSupabase } from "@/lib/supabase";
import { deleteVibeTag } from "@/app/admin/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public read endpoint returning all vibe tags sorted alphabetically by name.
 */
export async function GET() {
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from("vibe_tags")
      .select("id, name")
      .order("name");

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ vibeTags: data ?? [] });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Admin-authenticated endpoint to create a new vibe tag in `vibe_tags`.
 * Accepts JSON `{ name: string }`.
 */
export async function POST(req: Request) {
  try {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    const body = (await req.json().catch(() => null)) as { name?: unknown } | null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json({ error: "Vibe tag name is required." }, { status: 400 });
    }

    const supabase = getServiceClient();
    const { data, error } = await supabase
      .from("vibe_tags")
      .insert({ name })
      .select("id, name")
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json({ error: `"${name}" already exists.` }, { status: 409 });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    revalidatePath("/");
    revalidatePath("/restaurants");
    revalidatePath("/restaurants/table");
    revalidatePath("/restaurants/suggestions");
    revalidatePath("/map");
    revalidatePath("/admin");

    return NextResponse.json({ ok: true, vibeTag: data, name: data.name });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("api/admin/vibe-tags POST error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * Admin-authenticated endpoint to delete a vibe tag from `vibe_tags` AND strip
 * it from all `restaurants.vibe_tags` arrays.
 * Accepts `{ name: string }` JSON body or `?name=<tag>` query parameter.
 */
export async function DELETE(req: Request) {
  try {
    if (!(await isAdmin())) {
      return NextResponse.json({ error: "Not authorized." }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const queryName = searchParams.get("name")?.trim() ?? "";
    const body = (await req.json().catch(() => null)) as { name?: unknown } | null;
    const bodyName = typeof body?.name === "string" ? body.name.trim() : "";
    const name = queryName || bodyName;

    if (!name) {
      return NextResponse.json({ error: "Vibe tag name is required." }, { status: 400 });
    }

    await deleteVibeTag(name);
    return NextResponse.json({ ok: true, deleted: name });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("api/admin/vibe-tags DELETE error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

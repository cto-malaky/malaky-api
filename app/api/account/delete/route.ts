import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function POST(request: NextRequest) {
  try {
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.replace("Bearer ", "").trim();

    if (!token) {
      return NextResponse.json(
        { error: "غير مصرح لك." },
        { status: 401 }
      );
    }

    const supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_ANON_KEY!,
      {
        global: {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: "جلسة المستخدم غير صالحة." },
        { status: 401 }
      );
    }

    const userId = user.id;

    const cleanupTasks = await Promise.allSettled([
      supabaseAdmin.from("user_devices").delete().eq("user_id", userId),
      supabaseAdmin.from("user_favorites").delete().eq("user_id", userId),
      supabaseAdmin.from("notifications").delete().eq("user_id", userId),
      supabaseAdmin.from("addresses").delete().eq("user_id", userId),
    ]);

    const cleanupErrors = cleanupTasks
      .map((result) => {
        if (result.status === "fulfilled") {
          return result.value.error ?? null;
        }
        return result.reason ?? new Error("Unknown cleanup error");
      })
      .filter(Boolean);

    if (cleanupErrors.length > 0) {
      console.error("Cleanup errors:", cleanupErrors);
      return NextResponse.json(
        { error: "فشل أثناء تنظيف بيانات الحساب." },
        { status: 500 }
      );
    }

    const { error: deleteAuthError } =
      await supabaseAdmin.auth.admin.deleteUser(userId);

    if (deleteAuthError) {
      console.error("Delete auth user error:", deleteAuthError);
      return NextResponse.json(
        { error: "فشل حذف الحساب." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "تم حذف الحساب بنجاح.",
    });
  } catch (error) {
    console.error("Delete account route error:", error);

    return NextResponse.json(
      { error: "حدث خطأ غير متوقع." },
      { status: 500 }
    );
  }
}
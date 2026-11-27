import { NextRequest, NextResponse } from "next/server";
import axios from "axios";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { access_token } = body;

    if (!access_token) {
      return NextResponse.json(
        { error: "No access token" },
        { status: 400 }
      );
    }

    // ✅ 1. التحقق من Facebook
    const fbRes = await axios.get("https://graph.facebook.com/me", {
      params: {
        fields: "id,name,email",
        access_token,
      },
    });

    const fbUser = fbRes.data;

    if (!fbUser.id) {
      return NextResponse.json(
        { error: "Invalid Facebook token" },
        { status: 401 }
      );
    }

    const email =
      fbUser.email || `${fbUser.id}@facebook.com`;

    // ✅ 2. البحث عن المستخدم
    let { data: users } =
      await supabase.auth.admin.listUsers();

    let existingUser = users.users.find(
      (u) => u.email === email
    );

    // ✅ 3. إنشاء المستخدم إذا غير موجود
    if (!existingUser) {
      const { data, error } =
        await supabase.auth.admin.createUser({
          email,
          email_confirm: true,
          user_metadata: {
            full_name: fbUser.name,
            facebook_id: fbUser.id,
          },
        });

      if (error) throw error;
      existingUser = data.user;
    }

    // ✅ 4. إنشاء session مخصصة (JWT)
    const { data: tokenData, error: tokenError } =
      await supabase.auth.admin.generateLink({
        type: "magiclink",
        email,
      });

    if (tokenError) throw tokenError;

    return NextResponse.json({
      success: true,
      session: tokenData,
      user: existingUser,
    });
  } catch (err: any) {
    console.error("Facebook auth error:", err);

    return NextResponse.json(
      {
        error: err.message || "Internal server error",
      },
      { status: 500 }
    );
  }
}
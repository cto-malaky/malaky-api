import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { normalizePhone, isAllowedPalestineMobile } from "@/lib/auth/phone";

export const runtime = "nodejs";

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

function validatePassword(password: string) {
  if (password.length < 8) {
    return "كلمة المرور يجب أن تكون 8 أحرف على الأقل.";
  }

  return null;
}


export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const phone = normalizePhone(body.phone || "");
    const password = String(body.password || "");
    const verificationToken = String(body.verificationToken || "").trim();

    if (!isAllowedPalestineMobile(phone)) {
      return NextResponse.json(
        { error: "رقم الهاتف غير صالح." },
        { status: 400 }
      );
    }

    const passwordError = validatePassword(password);
    if (passwordError) {
      return NextResponse.json({ error: passwordError }, { status: 400 });
    }

    if (!/^[a-f0-9]{64}$/i.test(verificationToken)) {
      return NextResponse.json(
        { error: "رمز التحقق المؤقت غير صالح." },
        { status: 400 }
      );
    }

    const { data: verifiedOtp, error: otpError } = await supabaseAdmin
      .from("phone_otps")
      .select("id, user_id")
      .eq("phone", phone)
      .eq("purpose", "reset_password")
      .eq("verification_token", verificationToken)
      .not("consumed_at", "is", null)
      .gt("verification_token_expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (otpError || !verifiedOtp?.user_id) {
      return NextResponse.json(
        { error: "انتهت صلاحية التحقق أو أنه غير صالح." },
        { status: 400 }
      );
    }

  

    const { error: updateError } =
      await supabaseAdmin.auth.admin.updateUserById(verifiedOtp.user_id, {
        password,
  });

    if (updateError) {
      console.error("Reset password update error:", updateError);

      return NextResponse.json(
        { error: "تعذر تغيير كلمة المرور." },
        { status: 500 }
      );
    }

    await supabaseAdmin
      .from("phone_otps")
      .update({
        verification_token: null,
        verification_token_expires_at: null,
      })
      .eq("id", verifiedOtp.id);

    return NextResponse.json({
      success: true,
      message: "تم تغيير كلمة المرور بنجاح.",
    });
  } catch (error) {
    console.error("Reset password error:", error);

    return NextResponse.json(
      { error: "حدث خطأ أثناء تغيير كلمة المرور." },
      { status: 500 }
    );
  }
}

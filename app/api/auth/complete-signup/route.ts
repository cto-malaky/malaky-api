// app/api/auth/complete-signup/route.tsss
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { normalizePhone, isAllowedPalestineMobile } from "@/lib/auth/phone";
import { findRegisteredUserByPhone } from "@/lib/auth/lookup";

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
    const firstName = String(body.firstName || "").trim();
    const lastName = String(body.lastName || "").trim();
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

    if (!firstName || !lastName) {
      return NextResponse.json(
        { error: "الرجاء إدخال الاسم الكامل." },
        { status: 400 }
      );
    }

    if (!/^[a-f0-9]{64}$/i.test(verificationToken)) {
      return NextResponse.json(
        { error: "رمز التحقق المؤقت غير صالح." },
        { status: 400 }
      );
    }

    const { data: verifiedOtp, error: otpError } = await supabaseAdmin
      .from("phone_otps")
      .select("id")
      .eq("phone", phone)
      .eq("purpose", "signup")
      .eq("verification_token", verificationToken)
      .not("consumed_at", "is", null)
      .gt("verification_token_expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (otpError || !verifiedOtp) {
      return NextResponse.json(
        { error: "انتهت صلاحية التحقق أو أنه غير صالح." },
        { status: 400 }
      );
    }

    // Defensive final check for the alternative complete-signup endpoint.
    if (await findRegisteredUserByPhone(phone)) {
      return NextResponse.json(
        { error: "هذا الرقم مسجل بالفعل. يرجى تسجيل الدخول." },
        { status: 409 },
      );
    }

    const { data: createdUser, error: createError } =
      await supabaseAdmin.auth.admin.createUser({
        phone,
        password,
        phone_confirm: true,
        user_metadata: {
          first_name: firstName,
          last_name: lastName,
          full_name: `${firstName} ${lastName}`,
        },
      });

    if (createError) {
      console.error("Create user error:", createError);

      const msg = createError.message?.toLowerCase() || "";

      if (
        msg.includes("already") ||
        msg.includes("registered") ||
        msg.includes("duplicate")
      ) {
        return NextResponse.json(
          { error: "هذا الرقم مسجل بالفعل. يرجى تسجيل الدخول." },
          { status: 409 }
        );
      }

      return NextResponse.json(
        { error: "تعذر إنشاء الحساب." },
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
      message: "تم إنشاء الحساب بنجاح.",
      userId: createdUser.user?.id,
    });
  } catch (error) {
    console.error("Complete signup error:", error);

    return NextResponse.json(
      { error: "حدث خطأ أثناء إنشاء الحساب." },
      { status: 500 }
    );
  }
}
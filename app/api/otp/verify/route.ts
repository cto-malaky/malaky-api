import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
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

function hashOtp(phone: string, code: string, purpose: string) {
  return crypto
    .createHmac("sha256", process.env.OTP_SECRET!)
    .update(`${phone}:${code}:${purpose}`)
    .digest("hex");
}

async function getAuthenticatedUser(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const token = authHeader?.replace("Bearer ", "").trim();

  if (!token) return null;

  const { data, error } = await supabaseAdmin.auth.getUser(token);

  if (error || !data.user) return null;

  return data.user;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const phone = normalizePhone(body.phone || "");
    const code = String(body.code || "").trim();
    const purpose = body.purpose || "signup";

    const authUser = await getAuthenticatedUser(request);

    if (purpose === "signup" && !authUser) {
      return NextResponse.json(
        { error: "غير مصرح لك." },
        { status: 401 }
      );
    }

    if (!isAllowedPalestineMobile(phone)) {
      return NextResponse.json(
        { error: "رقم الهاتف غير صالح." },
        { status: 400 }
      );
    }

    if (!/^\d{6}$/.test(code)) {
      return NextResponse.json(
        { error: "رمز التحقق غير صالح." },
        { status: 400 }
      );
    }

    if (!["signup", "reset_password"].includes(purpose)) {
      return NextResponse.json(
        { error: "نوع العملية غير صالح." },
        { status: 400 }
      );
    }

    let query = supabaseAdmin
      .from("phone_otps")
      .select("id, code_hash, attempts, max_attempts, expires_at, consumed_at")
      .eq("phone", phone)
      .eq("purpose", purpose)
      .is("consumed_at", null)
      .gt("expires_at", new Date().toISOString())
      .order("created_at", { ascending: false })
      .limit(1);

    if (purpose === "signup" && authUser) {
      query = query.eq("user_id", authUser.id);
    }

    const { data: otp, error } = await query.maybeSingle();

    if (error || !otp) {
      return NextResponse.json(
        { error: "انتهت صلاحية الرمز أو غير موجود." },
        { status: 400 }
      );
    }

    if (otp.attempts >= otp.max_attempts) {
      return NextResponse.json(
        { error: "تم تجاوز عدد المحاولات المسموح." },
        { status: 429 }
      );
    }

    // A signup number can become registered after the OTP was sent.
    // Recheck before consuming OTP; Supabase phone uniqueness remains the final guard.
    if (purpose === "signup" && await findRegisteredUserByPhone(phone)) {
      return NextResponse.json(
        { error: "هذا الرقم مسجل بالفعل. يرجى تسجيل الدخول." },
        { status: 409 },
      );
    }

    const expectedHash = hashOtp(phone, code, purpose);

    if (expectedHash !== otp.code_hash) {
      await supabaseAdmin
        .from("phone_otps")
        .update({ attempts: otp.attempts + 1 })
        .eq("id", otp.id);

      return NextResponse.json(
        { error: "رمز التحقق غير صحيح." },
        { status: 400 }
      );
    }

    const verificationToken = crypto.randomBytes(32).toString("hex");

    const verificationTokenExpiresAt = new Date(
      Date.now() + 10 * 60 * 1000
    ).toISOString();

    const { error: updateError } = await supabaseAdmin
      .from("phone_otps")
      .update({
        consumed_at: new Date().toISOString(),
        verification_token: verificationToken,
        verification_token_expires_at: verificationTokenExpiresAt,
      })
      .eq("id", otp.id);

    if (updateError) {
      console.error("OTP token update error:", updateError);
      return NextResponse.json(
        { error: "تعذر إتمام التحقق. حاول مرة أخرى." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      verified: true,
      verificationToken,
      message: "تم التحقق من رقم الهاتف.",
    });
  } catch (error) {
    console.error("Verify OTP error:", error);

    return NextResponse.json(
      { error: "حدث خطأ أثناء التحقق من الرمز." },
      { status: 500 }
    );
  }
}

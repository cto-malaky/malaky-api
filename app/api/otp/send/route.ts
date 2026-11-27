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
  },
);

const OTP_EXPIRY_MINUTES = 5;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_PER_PHONE_PER_HOUR = 5;
const MAX_PER_PHONE_PER_DAY = 12;

function toHadaraLocalPhone(phone: string) {
  return phone.replace("+970", "0").replace("+972", "0");
}

function generateOtp() {
  return crypto.randomInt(100000, 999999).toString();
}

function hashOtp(phone: string, code: string, purpose: string) {
  return crypto
    .createHmac("sha256", process.env.OTP_SECRET!)
    .update(`${phone}:${code}:${purpose}`)
    .digest("hex");
}

function getClientIp(request: NextRequest) {
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");

  if (forwardedFor) return forwardedFor.split(",")[0].trim();
  if (realIp) return realIp.trim();

  return "unknown";
}

async function assertIpRateLimit(ip: string) {
  if (!ip || ip === "unknown") return { allowed: true };

  const now = new Date();
  const nowIso = now.toISOString();

  const { data: record } = await supabaseAdmin
    .from("otp_ip_rate_limits")
    .select("id, attempts, blocked_until, window_started_at")
    .eq("ip", ip)
    .maybeSingle();

  if (record?.blocked_until && new Date(record.blocked_until) > now) {
    return {
      allowed: false,
      status: 429,
      message: "تم حظر طلبات التحقق مؤقتًا من هذه الشبكة. حاول لاحقًا.",
    };
  }

  const windowStartedAt = record?.window_started_at
    ? new Date(record.window_started_at)
    : null;

  const tenMinutesPassed =
    !windowStartedAt ||
    now.getTime() - windowStartedAt.getTime() > 10 * 60 * 1000;

  if (!record || tenMinutesPassed) {
    await supabaseAdmin.from("otp_ip_rate_limits").upsert({
      ip,
      attempts: 1,
      blocked_until: null,
      window_started_at: nowIso,
      updated_at: nowIso,
    });

    return { allowed: true };
  }

  const nextAttempts = record.attempts + 1;

  if (nextAttempts > 5) {
    const blockedUntil = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

    await supabaseAdmin
      .from("otp_ip_rate_limits")
      .update({
        attempts: nextAttempts,
        blocked_until: blockedUntil,
        updated_at: nowIso,
      })
      .eq("id", record.id);

    return {
      allowed: false,
      status: 429,
      message: "تم تجاوز عدد طلبات التحقق من هذه الشبكة. حاول بعد ساعة.",
    };
  }

  await supabaseAdmin
    .from("otp_ip_rate_limits")
    .update({
      attempts: nextAttempts,
      updated_at: nowIso,
    })
    .eq("id", record.id);

  return { allowed: true };
}

async function sendSms(phone: string, code: string) {
  const message = `رمز التحقق الخاص بتطبيق الملكي هو: ${code}`;
  const localPhone = toHadaraLocalPhone(phone);

  const url = new URL(
    "https://smsservice.hadara.ps/SMS.ashx/bulkservice/sessionvalue/sendmessage/",
  );

  url.searchParams.set("apikey", process.env.HADARA_SMS_API_KEY!);
  url.searchParams.set("to", localPhone);
  url.searchParams.set("msg", message);

  const response = await fetch(url.toString(), {
    method: "GET",
    cache: "no-store",
  });

  const text = await response.text();

  console.log("Hadara SMS response:", text);

  if (!response.ok) {
    throw new Error(`HADARA_SMS_FAILED: ${text}`);
  }

  return text;
}

async function assertRateLimit(phone: string, purpose: string) {
  const now = Date.now();

  const cooldownSince = new Date(
    now - RESEND_COOLDOWN_SECONDS * 1000,
  ).toISOString();

  const hourSince = new Date(now - 60 * 60 * 1000).toISOString();

  const daySince = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  const { data: recentOtp } = await supabaseAdmin
    .from("phone_otps")
    .select("id, created_at")
    .eq("phone", phone)
    .eq("purpose", purpose)
    .gte("created_at", cooldownSince)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recentOtp) {
    return {
      allowed: false,
      status: 429,
      message: "انتظر دقيقة قبل طلب رمز جديد.",
    };
  }

  const { count: hourlyCount } = await supabaseAdmin
    .from("phone_otps")
    .select("id", { count: "exact", head: true })
    .eq("phone", phone)
    .eq("purpose", purpose)
    .gte("created_at", hourSince);

  if ((hourlyCount ?? 0) >= MAX_PER_PHONE_PER_HOUR) {
    return {
      allowed: false,
      status: 429,
      message: "تم تجاوز الحد المسموح لإرسال الرموز خلال ساعة.",
    };
  }

  const { count: dailyCount } = await supabaseAdmin
    .from("phone_otps")
    .select("id", { count: "exact", head: true })
    .eq("phone", phone)
    .eq("purpose", purpose)
    .gte("created_at", daySince);

  if ((dailyCount ?? 0) >= MAX_PER_PHONE_PER_DAY) {
    return {
      allowed: false,
      status: 429,
      message: "تم تجاوز الحد اليومي لإرسال رموز التحقق.",
    };
  }

  return { allowed: true };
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
    const purpose = body.purpose || "signup";

    const authUser = await getAuthenticatedUser(request);

    if (!authUser) {
      return NextResponse.json({ error: "غير مصرح لك." }, { status: 401 });
    }

    if (!["signup", "reset_password"].includes(purpose)) {
      return NextResponse.json(
        { error: "نوع العملية غير صالح." },
        { status: 400 },
      );
    }

    if (!isAllowedPalestineMobile(phone)) {
      return NextResponse.json(
        { error: "رقم الهاتف غير صالح. يرجى إدخال رقم جوال فلسطيني صحيح." },
        { status: 400 },
      );
    }

    const ip = getClientIp(request);

    const ipRateLimit = await assertIpRateLimit(ip);

    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { error: ipRateLimit.message },
        { status: ipRateLimit.status },
      );
    }

    const existingUser = await findRegisteredUserByPhone(phone);
    const exists = !!existingUser;

if (purpose === "signup" && exists) {
  return NextResponse.json(
    { error: "هذا الرقم مسجل بالفعل. يرجى تسجيل الدخول." },
    { status: 409 },
  );
}

if (purpose === "reset_password" && !exists) {
  return NextResponse.json(
    { error: "لا يوجد حساب مرتبط بهذا الرقم." },
    { status: 404 },
  );
}

    const rateLimit = await assertRateLimit(phone, purpose);

    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: rateLimit.message },
        { status: rateLimit.status },
      );
    }

    const code = generateOtp();
    const codeHash = hashOtp(phone, code, purpose);

    const expiresAt = new Date(
      Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000,
    ).toISOString();

    await sendSms(phone, code);

    const { error: insertError } = await supabaseAdmin
      .from("phone_otps")
      .insert({
        user_id: purpose === "reset_password" ? existingUser!.id : authUser.id,
        phone,
        code_hash: codeHash,
        purpose,
        expires_at: expiresAt,
      });

    if (insertError) {
      console.error("OTP insert error:", insertError);
      return NextResponse.json(
        { error: "تم إرسال الرمز لكن تعذر حفظه. حاول مرة أخرى لاحقًا." },
        { status: 500 },
      );
    }

    return NextResponse.json({
      success: true,
      message: "تم إرسال رمز التحقق.",
    });
  } catch (error) {
    console.error("Send OTP error:", error);

    return NextResponse.json(
      { error: "حدث خطأ أثناء إرسال رمز التحقق." },
      { status: 500 },
    );
  }
}

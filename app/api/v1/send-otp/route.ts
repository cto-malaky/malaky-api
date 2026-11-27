import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import twilio from "twilio";

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_ANON_KEY!
);

const client = twilio(
  process.env.TWILIO_ACCOUNT_SID!,
  process.env.TWILIO_AUTH_TOKEN!
);

function generateOTP() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export async function POST(req: Request) {
  const { phone } = await req.json();
  const otp = generateOTP();

  // احفظ OTP في Supabase
  await supabase.from("otps").insert({ phone, otp });

  // أرسل OTP عبر واتساب
  await client.messages.create({
    from: "whatsapp:+14155238886",
    to: `whatsapp:${phone}`,
    body: `رمز التحقق لتطبيق الدجاج الملكي هو: ${otp}`,
  });

  return NextResponse.json({ success: true });
}
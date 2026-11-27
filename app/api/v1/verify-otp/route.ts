import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_ANON_KEY!
);

export async function POST(req: Request) {
  const { phone, otp } = await req.json();

  // نشر على ننن تحقق من OTP
  const { data, error } = await supabase
    .from("otps")
    .select("*")
    .eq("phone", phone)
    .eq("otp", otp)
    .limit(1)
    .single();

  if (data) {
    // احذف الـ OTP بعد الاستخدام
    await supabase.from("otps").delete().eq("id", data.id);

    return NextResponse.json({ success: true, message: "OTP صحيح" });
  }

  return NextResponse.json({ success: false, message: "OTP غير صحيح" });
}
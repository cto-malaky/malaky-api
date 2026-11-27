// app/api/request-sender/route.ts
import { NextResponse } from "next/server";

export async function GET() {
  try {
    const res = await fetch(
      process.env.TWEETSMS_API_URL + "/newsender",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          user: "its-mahmoud",
          password: "0592939692!Zz",
          sendertext: "Almalaky",
        }),
      }
    );

    const result = await res.text();

    return NextResponse.json({
      success: true,
      provider_response: result,
    });
  } catch (error) {
    return NextResponse.json({
      success: false,
      error: "error requesting sender",
    });
  }
}
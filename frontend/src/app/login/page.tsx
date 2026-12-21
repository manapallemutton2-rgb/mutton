"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@/lib/router";
import { User, Phone, MapPin, ArrowRight, Loader2 } from "lucide-react";
import { setSession, getRole } from "@/lib/session";
import { customerLogin, getCommunities } from "@/lib/api";
import { PosterSection } from "@/components/PosterSection";
import { PosterPopup } from "@/components/PosterPopup";
import { usePageTitle } from "@/lib/use-page-title";

export default function LoginPage() {
  const navigate = useNavigate();
  usePageTitle("Login - Manapalle Products");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [communitySel, setCommunitySel] = useState("");
  const [otherCommunity, setOtherCommunity] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [otpStep, setOtpStep] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpMsg, setOtpMsg] = useState("");

  const { data: communities = [] } = useQuery({
    queryKey: ["communities"],
    queryFn: () => getCommunities(),
    staleTime: 300_000,
  });

  // Legacy `beforeLoad` guard: already-signed-in users skip the login screen.
  useEffect(() => {
    const role = getRole();
    if (role === "admin") navigate({ to: "/admin", replace: true });
    else if (role === "user") navigate({ to: "/shop", replace: true });
  }, [navigate]);

  const resolvedCommunity = () =>
    communitySel === "others"
      ? otherCommunity.trim()
      : (communities.find((c) => c.id === communitySel)?.name ?? null);

  const resendOtp = async () => {
    setError("");
    setLoading(true);
    try {
      const session = await customerLogin({
        data: { name: name.trim(), phone, community_name: resolvedCommunity() },
      });
      if (session.otp_required) {
        setOtpMsg("New OTP sent to your WhatsApp number.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send OTP. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!name.trim()) {
      setError("Please enter your name");
      return;
    }
    if (!/^\d{10}$/.test(phone)) {
      setError("Enter a valid 10-digit mobile number");
      return;
    }
    if (!otpStep) {
      if (!communitySel) {
        setError("Please select your community");
        return;
      }
      if (communitySel === "others" && !otherCommunity.trim()) {
        setError("Please type your community name");
        return;
      }
    } else if (!otpCode.trim()) {
      setError("Please enter the OTP sent to your WhatsApp");
      return;
    }

    setLoading(true);
    try {
      // The backend signs a token bound to this phone number; it is what
      // unlocks the order-history endpoint. With OTP enabled the first
      // call only sends the code (otp_required, no token yet).
      const session = await customerLogin({
        data: {
          name: name.trim(),
          phone,
          community_name: otpStep ? resolvedCommunity() : resolvedCommunity(),
          ...(otpStep ? { otp_code: otpCode.trim() } : {}),
        },
      });
      if (session.otp_required) {
        setOtpStep(true);
        setOtpMsg("OTP sent to your WhatsApp number. Enter it to continue.");
        setLoading(false);
        return;
      }
      setSession(
        session.name ?? name.trim(),
        session.phone ?? phone,
        "user",
        session.token,
        session.community_name,
      );
      window.location.href = "/shop";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log in. Please try again.");
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      <PosterPopup />
      {/* Left: About Us (desktop) */}
      <div className="hidden w-1/2 overflow-y-auto p-10 lg:block">
        <PosterSection />
        <div className="mt-4 space-y-1 rounded-xl bg-muted/30 px-5 py-4 text-sm text-muted-foreground">
          <p>Village Gungal, Yacharam Mandal,</p>
          <p>K.V.Rangareddy District - 501506</p>
          <p className="pt-1 font-semibold text-primary">Cell: 9030901233</p>
        </div>
      </div>

      {/* Right: Form */}
      <div className="flex w-full items-center justify-center px-4 sm:px-6 lg:w-1/2">
        <div className="w-full max-w-md">
          <div className="mb-8 text-center">
            <img
              src="/MM.jpeg"
              alt="Logo"
              className="mx-auto mb-3 h-20 w-20 rounded-2xl object-contain shadow-lg"
            />
            <h1 className="text-3xl font-bold text-primary leading-tight sm:text-4xl">
              <span className="block text-lg font-medium opacity-80 sm:text-xl">
                Manapalle Products
              </span>
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Fresh from the Village, Straight to Your Home — 9030901233
            </p>
            <div className="mt-1 flex items-center justify-center">
              <div className="inline-flex items-center gap-1.5 sm:gap-2 rounded-full bg-primary/10 px-3 sm:px-5 py-1.5 sm:py-2 text-xs sm:text-sm font-bold text-primary shadow-sm ring-1 ring-primary/20">
                <span>Powered by</span>
                <a href="https://aplustechservices.in" target="_blank" rel="noopener noreferrer">
                  <img
                    src="/A+.jpeg"
                    alt="A+ Tech"
                    className="h-6 w-6 sm:h-8 sm:w-8 rounded object-contain"
                  />
                </a>
                <span className="font-extrabold">A+ Tech Services</span>
              </div>
            </div>
          </div>

          <div className="mb-6">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Welcome back</h1>
            <p className="mt-2 text-lg text-muted-foreground">
              Enter your details to start ordering
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-5">
            <div>
              <label htmlFor="login-name" className="mb-2 block text-base font-medium">Your Name</label>
              <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                <span className="pl-5">
                  <User className="h-5 w-5 text-muted-foreground" />
                </span>
                <input
                  id="login-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name"
                  className="w-full bg-transparent px-4 py-4 text-base outline-none"
                  autoFocus
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-phone" className="mb-2 block text-base font-medium">Mobile Number</label>
              <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                <span className="flex items-center border-r bg-muted px-4 py-4 text-base text-muted-foreground">
                  +91
                </span>
                <span className="pl-4">
                  <Phone className="h-5 w-5 text-muted-foreground" />
                </span>
                <input
                  id="login-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                  placeholder="10-digit mobile number"
                  className="w-full bg-transparent px-3 py-4 text-base outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-community" className="mb-2 block text-base font-medium">Your Community</label>
              <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                <span className="pl-5">
                  <MapPin className="h-5 w-5 text-muted-foreground" />
                </span>
                <select
                  id="login-community"
                  value={communitySel}
                  onChange={(e) => setCommunitySel(e.target.value)}
                  className="w-full bg-transparent px-3 py-4 text-base outline-none"
                >
                  <option value="">Select your community</option>
                  {communities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value="others">Others</option>
                </select>
              </div>
              {communitySel === "others" && (
                <input
                  type="text"
                  aria-label="Your community name"
                  value={otherCommunity}
                  onChange={(e) => setOtherCommunity(e.target.value)}
                  placeholder="Type your community name"
                  className="mt-2 w-full rounded-xl border bg-background px-4 py-4 text-base outline-none focus:ring-2 focus:ring-primary"
                />
              )}
            </div>

            {otpStep && (
              <div className="rounded-xl border bg-background px-5 py-4">
                <label htmlFor="login-otp" className="mb-2 block text-base font-medium">
                  OTP sent to your WhatsApp
                </label>
                <input
                  id="login-otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="6-digit OTP"
                  className="w-full rounded-xl border bg-transparent px-4 py-4 text-base outline-none focus:ring-2 focus:ring-primary"
                  autoFocus
                />
                {otpMsg && <p className="mt-2 text-sm text-muted-foreground">{otpMsg}</p>}
                <div className="mt-3 flex gap-4 text-sm font-semibold">
                  <button type="button" onClick={resendOtp} disabled={loading} className="text-primary hover:underline disabled:opacity-60">
                    Resend OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => { setOtpStep(false); setOtpCode(""); setOtpMsg(""); setError(""); }}
                    className="text-primary hover:underline"
                  >
                    Change number
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-destructive/10 px-5 py-4 text-base text-destructive">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-3 rounded-xl bg-primary py-4 text-lg font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" /> Signing in...
                </>
              ) : (
                <>
                  {otpStep ? "Verify OTP" : "Start Shopping"}
                  <ArrowRight className="h-5 w-5" />
                </>
              )}
            </button>
          </form>

          <p className="mt-8 text-center text-sm text-muted-foreground">
            <a href="/admin-login" className="font-medium text-primary hover:underline">
              Admin Login
            </a>
          </p>

          {/* About Us (mobile) */}
          <div className="mt-10 lg:hidden">
            <PosterSection />
            <div className="mt-4 space-y-1 rounded-xl bg-muted/30 px-5 py-4 text-sm text-muted-foreground">
              <p>Village Gungal, Yacharam Mandal,</p>
              <p>K.V.Rangareddy District - 501506</p>
              <p className="pt-1 font-semibold text-primary">Cell: 9030901233</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

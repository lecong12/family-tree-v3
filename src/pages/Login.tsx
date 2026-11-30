import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { AuthLayout } from "@/components/AuthLayout";
import { IconLock, IconLogIn, IconMail, IconQrCode } from "@/components/icons";
import { QrScannerModal } from "@/components/QrScannerModal";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { track } from "@/lib/analytics";
import { getDemoClanIds } from "@/lib/queries/platformSettings";
import { supabase } from "@/lib/supabase";

import { t } from "@lingui/core/macro";
type Mode = "password" | "magic-link";

/** Chỉ nhận đường dẫn nội bộ (bắt đầu "/" nhưng không "//") để chống open-redirect. */
function safeNext(raw: string | null): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return null;
  return raw;
}

export default function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const signupHref = next
    ? `/signup?next=${encodeURIComponent(next)}`
    : "/signup";
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Dòng họ demo (cấu hình động ở /admin) — cho khách xem thử TRƯỚC khi đăng
  // nhập, giảm rơi ở trang /login (nguồn chính từ Facebook).
  const { data: demoClanIds } = useQuery({
    queryKey: ["demo-clan-ids"],
    queryFn: () => getDemoClanIds(),
    staleTime: 10 * 60 * 1000,
  });
  // Nhiều dòng họ demo → nút "Xem thử" mở dòng họ đầu tiên.
  const demoClanId = demoClanIds?.[0];


  function onScan(text: string) {
    setScannerOpen(false);
    // Trust only same-origin URLs (or relative). Anything else is
    // a hostile QR (sneaky phishing payload).
    try {
      const url = new URL(text, window.location.origin);
      if (url.origin !== window.location.origin) {
        setError(
          t`Mã QR không thuộc Dòng Họ Việt. Bỏ qua để bảo vệ tài khoản.`,
        );
        return;
      }
      // Hard-navigate so Supabase JS picks up the hash/code on
      // the fresh load.
      window.location.href = url.toString();
    } catch {
      setError(t`Mã QR không hợp lệ.`);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();

    if (busy) return;

    setError(null);
    setInfo(null);
    setBusy(true);

    try {
      const normalizedEmail = email.trim();

      if (mode === "password") {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password,
        });

        if (authError) {
          setError(authError.message);
          return;
        }

        track("signed_in", { method: "password" });
        navigate(next ?? "/");
      } else {
        const { error: otpError } = await supabase.auth.signInWithOtp({
          email: normalizedEmail,
          options: {
            emailRedirectTo: `${window.location.origin}${next ?? "/clans"}`,
          },
        });

        if (otpError) {
          setError(otpError.message);
          return;
        }

        track("login_link_sent");
        setInfo(t`Đã gửi liên kết đăng nhập. Kiểm tra email của bạn.`);
      }
    } catch (err) {
      console.error("[Login] Authentication failed:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Không thể kết nối để đăng nhập. Vui lòng kiểm tra mạng và thử lại.",
      );
    } finally {
      setBusy(false);
    }
  }


  return (
    <AuthLayout
      title={t`Đăng nhập`}
      subtitle={t`Xem cây gia phả và cùng vun đắp dòng họ của bạn.`}
    >
      <div className="space-y-5">
        {/* Xem thử gia phả mẫu — không cần đăng nhập. Cho khách mới thấy sản
            phẩm trước, rồi mới mời đăng nhập/đăng ký. */}
        {demoClanId && (
          <Link
            to={`/xem/clans/${demoClanId}`}
            onClick={() => track("demo_view_click")}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-md border border-primary/40 bg-primary/5 text-base font-medium text-primary hover:bg-primary/10"
          >
            {t`👀 Xem thử gia phả mẫu — không cần đăng nhập`}
          </Link>
        )}

        {/* Đăng nhập email/mật khẩu — phương thức mặc định. */}
        <form
          onSubmit={onSubmit}
          className="space-y-5 border-t border-divider pt-5"
        >
            <div className="space-y-2">
              <Label htmlFor="email" required>
                Email
              </Label>
              <Input
                icon={<IconMail />}
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ban@example.com"
              />
            </div>

            {mode === "password" && (
              <div className="space-y-2">
                <Label htmlFor="password" required>
                  {t`Mật khẩu`}
                </Label>
                <Input
                  icon={<IconLock />}
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t`Mật khẩu (tối thiểu 8 ký tự)`}
                />
                <div className="text-right">
                  <Link
                    to="/forgot-password"
                    className="text-sm text-primary hover:underline"
                  >
                    {t`Quên mật khẩu?`}
                  </Link>
                </div>
              </div>
            )}

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {info && (
              <Alert>
                <AlertDescription>{info}</AlertDescription>
              </Alert>
            )}

            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? (
                t`Đang xử lý…`
              ) : (
                <>
                  <IconLogIn className="h-4 w-4 mr-1.5" />
                  {mode === "password"
                    ? t`Đăng nhập`
                    : t`Gửi liên kết qua email`}
                </>
              )}
            </Button>

            {mode === "password" && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => setScannerOpen(true)}
              >
                <IconQrCode className="h-4 w-4 mr-1.5" />
                {t`Đăng nhập nhanh (quét mã QR)`}
              </Button>
            )}

            <button
              type="button"
              onClick={() => {
                setMode(mode === "password" ? "magic-link" : "password");
                setError(null);
                setInfo(null);
              }}
              className="block w-full text-center text-base text-primary hover:underline"
            >
              {mode === "password"
                ? t`Đăng nhập bằng liên kết qua email`
                : t`Dùng mật khẩu`}
            </button>
        </form>

        <p className="text-center text-base text-muted-foreground">
          {t`Chưa có tài khoản?`}{" "}
          <Link to={signupHref} className="text-primary hover:underline">
            {t`Đăng ký`}
          </Link>
        </p>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDecode={onScan}
        title={t`Quét mã QR`}
        description={t`Hướng camera vào mã QR hiển thị trên thiết bị đã đăng nhập (Tài khoản → Đăng nhập trên điện thoại).`}
      />
    </AuthLayout>
  );
}

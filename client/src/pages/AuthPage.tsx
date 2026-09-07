import { useState, useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { trackEvent } from "@/lib/analytics";

async function loginUser(data: { username: string; password: string }) {
  const res = await fetch("/api/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: "Login failed" }));
    throw new Error(err.message || "Login failed");
  }
  return res.json();
}

async function registerUser(data: { username: string; password: string; email?: string }) {
  const res = await fetch("/api/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: "Registration failed" }));
    throw new Error(err.message || "Registration failed");
  }
  return res.json();
}

async function forgotPassword(email: string) {
  const res = await fetch("/api/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => ({ message: "Request failed" }));
  if (!res.ok) throw new Error(data.message || "Request failed");
  return data;
}

type Mode = "login" | "register" | "forgot";

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg">
      <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
      <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
      <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
      <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
    </svg>
  );
}

export default function AuthPage() {
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [forgotSent, setForgotSent] = useState(false);
  const { toast } = useToast();

  // Check whether Google OAuth is configured on the server
  const { data: providers } = useQuery<{ google: boolean }>({
    queryKey: ["/api/auth/providers"],
    staleTime: Infinity,
  });
  const googleEnabled = providers?.google ?? false;
  const isEmbeddedPreview = window.self !== window.top;

  // Show error from Google OAuth redirect (e.g. ?auth-error=no-account)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth-error");
    if (authError === "no-account") {
      toast({
        title: "Account not found",
        description: "No account is linked to that Google address. Contact the workspace admin to get access.",
        variant: "destructive",
      });
      // Clean up the URL
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const loginMutation = useMutation({
    mutationFn: loginUser,
    onSuccess: () => {
      trackEvent("auth_login_succeeded", { auth_method: "local" });
      queryClient.invalidateQueries({ queryKey: ["/api/user"] });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const registerMutation = useMutation({
    mutationFn: registerUser,
    onSuccess: () => {
      trackEvent("auth_registration_succeeded", { auth_method: "local" });
      queryClient.invalidateQueries({ queryKey: ["/api/user"] });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const forgotMutation = useMutation({
    mutationFn: forgotPassword,
    onSuccess: () => setForgotSent(true),
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "forgot") {
      if (!email.trim()) {
        toast({ title: "Error", description: "Please enter your email", variant: "destructive" });
        return;
      }
      forgotMutation.mutate(email.trim());
      return;
    }
    if (!username.trim() || !password.trim()) {
      toast({ title: "Error", description: "Please enter both username and password", variant: "destructive" });
      return;
    }
    if (mode === "login") {
      loginMutation.mutate({ username: username.trim(), password });
    } else {
      if (password.length < 6) {
        toast({ title: "Error", description: "Password must be at least 6 characters", variant: "destructive" });
        return;
      }
      registerMutation.mutate({ username: username.trim(), password, email: email.trim() || undefined });
    }
  };

  const isLoading = loginMutation.isPending || registerMutation.isPending || forgotMutation.isPending;

  const title = mode === "login" ? "Sign In" : mode === "register" ? "Create Account" : "Reset Password";

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="flex items-center justify-center gap-2">
            <div className="size-10 rounded-lg bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-bold text-xl">E</span>
            </div>
          </div>
          <h1 className="text-2xl font-bold tracking-tight" data-testid="text-app-title">Equity Decision Desk</h1>
          <p className="text-sm text-muted-foreground">Professional equity portfolio management</p>
        </div>

        <Card>
          <CardHeader className="pb-4">
            <CardTitle className="text-lg">{title}</CardTitle>
          </CardHeader>
          <CardContent>
            {/* Google Sign-In — shown on login screen when configured */}
            {mode === "login" && googleEnabled && (
              <div className="mb-4 space-y-3">
                <a
                  href="/auth/google"
                  target={isEmbeddedPreview ? "_blank" : undefined}
                  rel={isEmbeddedPreview ? "noopener noreferrer" : undefined}
                  className="flex items-center justify-center gap-2 w-full border rounded-md px-4 py-2 text-sm font-medium hover:bg-muted transition-colors"
                >
                  <GoogleIcon />
                  Sign in with Google
                </a>
                {isEmbeddedPreview && (
                  <p className="text-center text-xs text-muted-foreground">
                    Google sign-in opens in a new tab.
                  </p>
                )}
                <div className="relative">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-card px-2 text-muted-foreground">or</span>
                  </div>
                </div>
              </div>
            )}

            {mode === "forgot" && forgotSent ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground" data-testid="text-forgot-sent">
                  If an account with that email exists, we've sent a link to reset your password.
                  Check your inbox (and spam folder). The link expires in 1 hour.
                </p>
                <Button
                  className="w-full"
                  variant="outline"
                  data-testid="button-back-to-login"
                  onClick={() => { setMode("login"); setForgotSent(false); setEmail(""); }}
                >
                  Back to sign in
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                {mode !== "forgot" && (
                  <div className="space-y-2">
                    <Label htmlFor="username">Username</Label>
                    <Input
                      id="username"
                      name="username"
                      data-testid="input-username"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Enter your username"
                      autoComplete="username"
                      disabled={isLoading}
                    />
                  </div>
                )}

                {(mode === "register" || mode === "forgot") && (
                  <div className="space-y-2">
                    <Label htmlFor="email">
                      Email {mode === "register" && <span className="text-muted-foreground font-normal">(for password recovery)</span>}
                    </Label>
                    <Input
                      id="email"
                      name="email"
                      data-testid="input-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      disabled={isLoading}
                    />
                  </div>
                )}

                {mode !== "forgot" && (
                  <div className="space-y-2">
                    <Label htmlFor="password">Password</Label>
                    <Input
                      id="password"
                      name="password"
                      data-testid="input-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === "login" ? "Enter your password" : "Min. 6 characters"}
                      autoComplete={mode === "login" ? "current-password" : "new-password"}
                      disabled={isLoading}
                    />
                  </div>
                )}

                <Button
                  type="submit"
                  data-testid="button-submit-auth"
                  className="w-full"
                  disabled={isLoading}
                >
                  {isLoading
                    ? "Please wait..."
                    : mode === "login"
                    ? "Sign In"
                    : mode === "register"
                    ? "Create Account"
                    : "Send reset link"}
                </Button>
              </form>
            )}

            {mode === "login" && (
              <div className="mt-3 text-center">
                <button
                  data-testid="button-forgot-password"
                  type="button"
                  onClick={() => { setMode("forgot"); setForgotSent(false); }}
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                  disabled={isLoading}
                >
                  Forgot password?
                </button>
              </div>
            )}

            <div className="mt-4 text-center">
              {mode === "forgot" ? (
                <button
                  data-testid="button-toggle-auth"
                  type="button"
                  onClick={() => { setMode("login"); setForgotSent(false); }}
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                  disabled={isLoading}
                >
                  Back to sign in
                </button>
              ) : (
                <button
                  data-testid="button-toggle-auth"
                  type="button"
                  onClick={() => setMode(mode === "login" ? "register" : "login")}
                  className="text-sm text-muted-foreground hover:text-foreground transition-colors"
                  disabled={isLoading}
                >
                  {mode === "login" ? "Don't have an account? Create one" : "Already have an account? Sign in"}
                </button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

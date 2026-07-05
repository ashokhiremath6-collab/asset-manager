import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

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

export default function AuthPage() {
  const [mode, setMode] = useState<Mode>("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [forgotSent, setForgotSent] = useState(false);
  const { toast } = useToast();

  const loginMutation = useMutation({
    mutationFn: loginUser,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user"] });
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
    },
  });

  const registerMutation = useMutation({
    mutationFn: registerUser,
    onSuccess: () => {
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

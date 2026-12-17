import React, { useEffect, useState } from "react";
import { Button, Card, Chip, Input, Separator, Spinner } from "@heroui/react";
import {
  ArrowLeft,
  BarChart3,
  KeyRound,
  LogOut,
  Shield,
  Trash2,
} from "lucide-react";
import type { AdminStatus, QuizSummary } from "../../shared/types";
import {
  adminChangePassword,
  adminLogin,
  adminLogout,
  deleteQuiz,
  getAdminStatus,
  getUsageStats,
  listQuizzes,
  type UsageStatsResponse,
} from "../lib/api";

interface AdminPageProps {
  onBack: () => void;
}

export function AdminPage({ onBack }: AdminPageProps) {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [stats, setStats] = useState<UsageStatsResponse | null>(null);
  const [quizzes, setQuizzes] = useState<QuizSummary[]>([]);
  const [showChangeForm, setShowChangeForm] = useState(false);

  const loadDashboardData = async () => {
    try {
      const [s, q] = await Promise.all([getUsageStats(), listQuizzes()]);
      setStats(s);
      setQuizzes(q);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    getAdminStatus()
      .then((st) => {
        setStatus(st);
        if (st.authenticated && !st.mustChangePassword) {
          loadDashboardData();
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load admin status"))
      .finally(() => setLoading(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const st = await adminLogin(username, password);
      setStatus(st);
      setCurrentPassword(password);
      setNewUsername(st.username || "admin");
      setPassword("");
      if (!st.mustChangePassword) {
        await loadDashboardData();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("New passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const st = await adminChangePassword({
        currentPassword,
        newPassword,
        newUsername: newUsername.trim() || undefined,
      });
      setStatus(st);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setShowChangeForm(false);
      setNotice("Admin credentials updated!");
      await loadDashboardData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update password");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await adminLogout();
    setStatus({ authenticated: false, adminOnlyDelete: status?.adminOnlyDelete ?? true });
    setStats(null);
    setQuizzes([]);
    setNotice("Signed out.");
  };

  const handleDeleteQuiz = async (quiz: QuizSummary) => {
    if (!window.confirm(`Permanently delete "${quiz.title}"?`)) return;
    setError(null);
    try {
      await deleteQuiz(quiz.id);
      setQuizzes((prev) => prev.filter((q) => q.id !== quiz.id));
      setNotice(`Deleted "${quiz.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" onPress={onBack}>
          <ArrowLeft size={16} /> Back to Galaxy Button
        </Button>
        {status?.authenticated && (
          <div className="flex items-center gap-2">
            <Chip color="success" variant="soft" className="font-bold">
              <Shield size={13} /> {status.username}
            </Chip>
            <Button size="sm" variant="secondary" onPress={handleLogout}>
              <LogOut size={15} /> Sign Out
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-red-600 dark:text-red-300 text-sm font-semibold">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-sm font-semibold">
          {notice}
        </div>
      )}

      {/* 1. Not Logged In */}
      {!status?.authenticated && (
        <Card className="max-w-md mx-auto shadow-xl">
          <Card.Header className="flex-col items-start gap-1">
            <Card.Title className="text-2xl font-black flex items-center gap-2">
              <Shield size={22} className="text-[var(--accent)]" /> Platform Admin
            </Card.Title>
            <Card.Description>
              Sign in to manage saved trivia games and view usage analytics.
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase text-[var(--muted)]">Username</label>
                <Input
                  fullWidth
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase text-[var(--muted)]">Password</label>
                <Input
                  fullWidth
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <Button type="submit" size="lg" variant="primary" fullWidth isDisabled={busy} className="font-black">
                {busy ? "Signing in..." : "Sign In"}
              </Button>
            </form>
          </Card.Content>
        </Card>
      )}

      {/* 2. Forced First-Login Password Change */}
      {status?.authenticated && status.mustChangePassword && (
        <Card className="max-w-md mx-auto shadow-xl border-2 border-amber-500/60">
          <Card.Header className="flex-col items-start gap-1">
            <Chip color="warning" variant="soft" className="font-bold">
              First-Time Setup Required
            </Chip>
            <Card.Title className="text-2xl font-black flex items-center gap-2">
              <KeyRound size={22} /> Set Your Admin Password
            </Card.Title>
            <Card.Description>
              Change the temporary password before accessing Platform Admin controls.
            </Card.Description>
          </Card.Header>
          <Card.Content>
            <form onSubmit={handleChangePassword} className="space-y-4">
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase text-[var(--muted)]">
                  Admin Username
                </label>
                <Input
                  fullWidth
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="admin"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase text-[var(--muted)]">
                  Current Password
                </label>
                <Input
                  fullWidth
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase text-[var(--muted)]">
                  New Password (8+ chars)
                </label>
                <Input
                  fullWidth
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold uppercase text-[var(--muted)]">
                  Confirm New Password
                </label>
                <Input
                  fullWidth
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </div>
              <Button type="submit" size="lg" variant="primary" fullWidth isDisabled={busy} className="font-black">
                {busy ? "Saving..." : "Save Password & Continue"}
              </Button>
            </form>
          </Card.Content>
        </Card>
      )}

      {/* 3. Admin Dashboard */}
      {status?.authenticated && !status.mustChangePassword && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl sm:text-3xl font-black flex items-center gap-2">
                <BarChart3 size={26} className="text-[var(--accent)]" /> Platform Admin Dashboard
              </h1>
              <p className="text-sm text-[var(--muted)]">
                Delete protection:{" "}
                <strong>{status.adminOnlyDelete ? "Admin-only (active)" : "Creator + Admin"}</strong>
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setShowChangeForm((v) => !v);
                setNewUsername(status.username || "admin");
              }}
            >
              <KeyRound size={15} /> Change Password
            </Button>
          </div>

          {showChangeForm && (
            <Card>
              <Card.Content>
                <form onSubmit={handleChangePassword} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    placeholder="Username"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                  />
                  <Input
                    type="password"
                    placeholder="Current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                  <Input
                    type="password"
                    placeholder="New password (8+ chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                  <Input
                    type="password"
                    placeholder="Confirm new password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                  <div className="sm:col-span-2 flex justify-end gap-2">
                    <Button variant="ghost" onPress={() => setShowChangeForm(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="primary" isDisabled={busy}>
                      Update Credentials
                    </Button>
                  </div>
                </form>
              </Card.Content>
            </Card>
          )}

          {stats && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card>
                <Card.Content className="p-4">
                  <div className="text-xs font-bold uppercase text-[var(--muted)]">Active Rooms</div>
                  <div className="text-3xl font-black text-[var(--accent)]">{stats.activeRooms}</div>
                </Card.Content>
              </Card>
              <Card>
                <Card.Content className="p-4">
                  <div className="text-xs font-bold uppercase text-[var(--muted)]">7-Day Users</div>
                  <div className="text-3xl font-black">{stats.last7d.uniqueUsers}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {stats.last7d.roomsCreated} rooms • {stats.last7d.playersJoined} joins
                  </div>
                </Card.Content>
              </Card>
              <Card>
                <Card.Content className="p-4">
                  <div className="text-xs font-bold uppercase text-[var(--muted)]">30d Recurring</div>
                  <div className="text-3xl font-black text-emerald-500">
                    {stats.last30d.recurringUsers}
                  </div>
                  <div className="text-xs text-[var(--muted)]">
                    of {stats.last30d.uniqueUsers} monthly users
                  </div>
                </Card.Content>
              </Card>
              <Card>
                <Card.Content className="p-4">
                  <div className="text-xs font-bold uppercase text-[var(--muted)]">All-Time AI</div>
                  <div className="text-3xl font-black">{stats.allTime.aiQuizzesGenerated}</div>
                  <div className="text-xs text-[var(--muted)]">
                    {stats.allTime.factChecksRun} fact-checks
                  </div>
                </Card.Content>
              </Card>
            </div>
          )}

          <Separator />

          <div className="space-y-3">
            <h2 className="text-xl font-black">Saved Trivia Games ({quizzes.length})</h2>
            <div className="space-y-2">
              {quizzes.map((q) => (
                <Card key={q.id}>
                  <Card.Content className="p-4 flex-row items-center justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <div className="font-black text-base flex items-center gap-2 flex-wrap">
                        <span>{q.title}</span>
                        <Chip size="sm" variant="soft">
                          {q.category}
                        </Chip>
                        {!q.isPublic && (
                          <Chip size="sm" color="warning" variant="soft">
                            Private
                          </Chip>
                        )}
                      </div>
                      <div className="text-xs text-[var(--muted)]">
                        {q.questionCount} questions • {q.playCount} plays • by {q.authorName}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="danger-soft"
                      onPress={() => handleDeleteQuiz(q)}
                    >
                      <Trash2 size={15} /> Delete
                    </Button>
                  </Card.Content>
                </Card>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

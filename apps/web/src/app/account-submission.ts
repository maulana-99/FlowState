type User = { username: string; display_name: string };
type Transport = <T>(path: string, token?: string, init?: RequestInit) => Promise<T>;
type Submission = {
  setupRequired: boolean;
  username: string;
  password: string;
  bootstrapSecret: string;
};
type State = {
  setBusy: (value: boolean) => void;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
  setSetupRequired: (value: boolean) => void;
  setPassword: (value: string) => void;
  setBootstrapSecret: (value: string) => void;
  setUser: (value: User) => void;
  setToken: (value: string) => void;
};

// Shared by the page's submit handler and transport/state regression tests.
export async function submitAccount(input: Submission, request: Transport, state: State) {
  const { setupRequired, username, password, bootstrapSecret } = input;
  const { setBusy, setError, setNotice, setSetupRequired, setPassword, setBootstrapSecret, setUser, setToken } = state;
  setBusy(true);
  setError("");
  setNotice("");
  try {
    if (setupRequired) {
      await request("/api/v1/setup", undefined, {
        method: "POST",
        headers: { "X-FlowState-Bootstrap-Secret": bootstrapSecret },
        body: JSON.stringify({ username, password }),
      });
      setSetupRequired(false);
      setPassword("");
      setNotice("Akun pemilik FlowState dibuat. Masuk untuk melanjutkan.");
    } else {
      const session = await request<{ token: string; user: User }>("/api/v1/session", undefined, {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      setUser(session.user);
      setToken(session.token);
      setPassword("");
    }
  } catch (cause) {
    const status = cause instanceof Error && "status" in cause ? cause.status : undefined;
    // A lost/unreadable response or 5xx does not prove the transaction failed.
    // Reconcile once; never automatically repeat the owner-creation request.
    if (setupRequired && (status === 409 || typeof status !== "number" || status >= 500)) {
      setBootstrapSecret("");
      try {
        const status = await request<{ setup_required: boolean }>("/api/v1/setup/status");
        if (typeof status?.setup_required !== "boolean") throw new Error("Invalid setup status");
        setSetupRequired(status.setup_required);
        if (!status.setup_required) {
          setPassword("");
          setNotice("Setup sudah selesai. Masuk dengan akun pemilik.");
        } else {
          setError("Setup belum selesai. Coba lagi dengan secret bootstrap operator.");
        }
      } catch {
        setError("Hasil setup belum dapat dipastikan. Status setup tidak dapat dibaca. Muat ulang untuk memeriksa status sebelum mencoba setup lagi.");
      }
    } else {
      setError(cause instanceof Error ? cause.message : "Permintaan gagal. Coba lagi.");
    }
  } finally {
    // Bootstrap is never retained after an attempt or reused for login.
    setBootstrapSecret("");
    setBusy(false);
  }
}

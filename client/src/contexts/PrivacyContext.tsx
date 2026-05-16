import { createContext, useContext, useState, useEffect } from "react";

interface PrivacyContextValue {
  privacyMode: boolean;
  togglePrivacy: () => void;
}

const PrivacyContext = createContext<PrivacyContextValue>({
  privacyMode: false,
  togglePrivacy: () => {},
});

export function PrivacyProvider({ children }: { children: React.ReactNode }) {
  const [privacyMode, setPrivacyMode] = useState(() =>
    localStorage.getItem("privacyMode") === "true"
  );

  useEffect(() => {
    localStorage.setItem("privacyMode", String(privacyMode));
    if (privacyMode) {
      document.documentElement.classList.add("privacy-mode");
    } else {
      document.documentElement.classList.remove("privacy-mode");
    }
  }, [privacyMode]);

  useEffect(() => {
    if (localStorage.getItem("privacyMode") === "true") {
      document.documentElement.classList.add("privacy-mode");
    }
  }, []);

  const togglePrivacy = () => setPrivacyMode((p) => !p);

  return (
    <PrivacyContext.Provider value={{ privacyMode, togglePrivacy }}>
      {children}
    </PrivacyContext.Provider>
  );
}

export function usePrivacy() {
  return useContext(PrivacyContext);
}

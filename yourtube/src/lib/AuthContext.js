import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "firebase/auth";

import { useState, createContext, useEffect, useContext } from "react";
import { provider, auth } from "./firebase";
import axiosInstance from "./axiosinstance";

/** @type {import("react").Context<any>} */
const UserContext = createContext(null);
export const UserProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [pendingLoginChallenge, setPendingLoginChallenge] =
    useState(null);
  const [authenticationError, setAuthenticationError] = useState("");

  const login = (userdata) => {
    setUser(userdata);
    setAuthenticationError("");
    localStorage.setItem("user", JSON.stringify(userdata));
  };

  const logoutLocally = async () => {
    setUser(null);
    setPendingLoginChallenge(null);
    setAuthenticationError("");
    localStorage.removeItem("user");
    delete axiosInstance.defaults.headers.common["Authorization"];

    try {
      await signOut(auth);
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const logout = async () => {
    if (user) {
      try {
        await axiosInstance.post("/user/logout");
      } catch (error) {
        console.error("Server sign-out error:", error);
      }
    }

    await logoutLocally();
  };

  const handlegooglesignin = async () => {
    setAuthenticationError("");
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error("Google sign-in error:", error);
      setAuthenticationError(
        error?.message || "Google sign-in was unsuccessful."
      );
    }
  };

  const clearAuthenticationError = () =>
    setAuthenticationError("");

  const verifyLoginOtp = async (code) => {
    if (!pendingLoginChallenge) {
      throw new Error("No security verification is pending.");
    }

    const response = await axiosInstance.post("/user/otp/verify", {
      challengeId: pendingLoginChallenge.challengeId,
      code,
    });
    setPendingLoginChallenge(null);
    login(response.data.result);
  };

  const resendLoginOtp = async () => {
    if (!pendingLoginChallenge) {
      throw new Error("No security verification is pending.");
    }

    const response = await axiosInstance.post("/user/otp/resend", {
      challengeId: pendingLoginChallenge.challengeId,
    });
    setPendingLoginChallenge((current) =>
      current
        ? {
            ...current,
            challengeId: response.data.challengeId,
            expiresAt: response.data.expiresAt,
            resendAfter: response.data.resendAfter,
          }
        : current
    );
  };

  useEffect(() => {
    let isMounted = true;
    let callbackSequence = 0;

    const unsubscribe = onAuthStateChanged(
      auth,
      async (firebaseuser) => {
        const sequenceId = ++callbackSequence;
        const isCurrentCallback = () =>
          isMounted && sequenceId === callbackSequence;

        if (!isCurrentCallback()) return;

        setAuthLoading(true);
        setUser(null);
        setPendingLoginChallenge(null);

        if (firebaseuser) {
          try {
            const token = await firebaseuser.getIdToken();
            if (!isCurrentCallback()) return;

            axiosInstance.defaults.headers.common["Authorization"] =
              `Bearer ${token}`;

            const response = await axiosInstance.post(
              "/user/login"
            );

            if (!isCurrentCallback()) return;

            if (response.data?.requiresOtp) {
              setPendingLoginChallenge({
                challengeId: response.data.challengeId,
                expiresAt: response.data.expiresAt,
                resendAfter: response.data.resendAfter,
                email: response.data.email,
              });
            } else {
              setPendingLoginChallenge(null);
              login(response.data.result);
            }
          } catch (error) {
            if (!isCurrentCallback()) return;

            console.error("Authentication error:", error);
            setUser(null);
            setPendingLoginChallenge(null);
            setAuthenticationError(
              error?.response?.data?.message ||
                "Unable to complete secure sign-in."
            );
            try {
              await signOut(auth);
            } catch (signOutError) {
              console.error(
                "Unable to clear incomplete Firebase sign-in:",
                signOutError
              );
            }
          }
        } else {
          setUser(null);
          setPendingLoginChallenge(null);
          localStorage.removeItem("user");

          delete axiosInstance.defaults.headers.common[
            "Authorization"
          ];
        }

        if (isCurrentCallback()) {
          setAuthLoading(false);
        }
      }
    );

    return () => {
      isMounted = false;
      callbackSequence += 1;
      unsubscribe();
    };
  }, []);

  return (
    <UserContext.Provider
      value={{
        user,
        login,
        logout,
        logoutLocally,
        handlegooglesignin,
        pendingLoginChallenge,
        verifyLoginOtp,
        resendLoginOtp,
        authenticationError,
        clearAuthenticationError,
        authLoading,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = () => useContext(UserContext);
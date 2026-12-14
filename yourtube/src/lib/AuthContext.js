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

  const login = (userdata) => {
    setUser(userdata);
    localStorage.setItem("user", JSON.stringify(userdata));
  };

  const logout = async () => {
    setUser(null);
    localStorage.removeItem("user");

    delete axiosInstance.defaults.headers.common["Authorization"];

    try {
      await signOut(auth);
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const handlegooglesignin = async () => {
    try {
      const result = await signInWithPopup(auth, provider);
      const firebaseuser = result.user;

      const token = await firebaseuser.getIdToken();

      axiosInstance.defaults.headers.common["Authorization"] =
        `Bearer ${token}`;

      const payload = {
        email: firebaseuser.email,
        name: firebaseuser.displayName,
        image:
          firebaseuser.photoURL ||
          "https://github.com/shadcn.png",
      };

      const response = await axiosInstance.post(
        "/user/login",
        payload
      );

      login(response.data.result);
    } catch (error) {
      console.error("Google sign-in error:", error);
    }
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      async (firebaseuser) => {
        if (firebaseuser) {
          try {
            const token = await firebaseuser.getIdToken();

            axiosInstance.defaults.headers.common["Authorization"] =
              `Bearer ${token}`;

            const payload = {
              email: firebaseuser.email,
              name: firebaseuser.displayName,
              image:
                firebaseuser.photoURL ||
                "https://github.com/shadcn.png",
            };

            const response = await axiosInstance.post(
              "/user/login",
              payload
            );

            login(response.data.result);
          } catch (error) {
            console.error("Authentication error:", error);
            setUser(null);
          }
        } else {
          setUser(null);
          localStorage.removeItem("user");

          delete axiosInstance.defaults.headers.common[
            "Authorization"
          ];
        }

        setAuthLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  return (
    <UserContext.Provider
      value={{
        user,
        login,
        logout,
        handlegooglesignin,
        authLoading,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = () => useContext(UserContext);
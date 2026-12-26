
import axios from "axios";
import { signOut } from "firebase/auth";
import { auth } from "./firebase";

const axiosInstance = axios.create({
  baseURL:
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    "http://localhost:5000",
  withCredentials: true,
});

// Automatically attach Firebase authentication token
axiosInstance.interceptors.request.use(
  async (config) => {
    const currentUser = auth.currentUser;

    if (currentUser) {
      const token = await currentUser.getIdToken();

      config.headers.Authorization = `Bearer ${token}`;
    }

    return config;
  },
  (error) => Promise.reject(error)
);

axiosInstance.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.data?.code === "SESSION_REVOKED") {
      delete axiosInstance.defaults.headers.common["Authorization"];
      signOut(auth).catch((signOutError) => {
        console.error("Unable to clear revoked Firebase session:", signOutError);
      });
    }

    return Promise.reject(error);
  }
);

export default axiosInstance;

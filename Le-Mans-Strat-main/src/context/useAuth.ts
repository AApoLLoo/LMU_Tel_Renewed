import { createContext, useContext } from 'react';

export interface User {
    id: number;
    username: string;
}

interface AuthContextType {
    user: User | null;
    token: string | null;
    login: (token: string, user: User) => void;
    logout: () => void;
    isAuthenticated: boolean;
}

// Provided by AuthProvider (AuthContext.tsx); kept apart so that file only exports a component (fast refresh).
export const AuthContext = createContext<AuthContextType>(null!);

export const useAuth = () => useContext(AuthContext);

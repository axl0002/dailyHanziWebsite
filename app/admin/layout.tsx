"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import Link from "next/link";
import { countForTab, QueueCountsProvider, useQueueCounts } from "./components/queue-counts";
import { isAdminOnlyPath } from "@/lib/adminAccess";

export default function AdminLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const router = useRouter();
    const pathname = usePathname();
    const [loading, setLoading] = useState(true);
    const [collapsed, setCollapsed] = useState(false);
    const [staffId, setStaffId] = useState<string | null>(null);
    const [isAdmin, setIsAdmin] = useState(false);

    useEffect(() => {
        let active = true;
        const checkUser = async () => {
            const {
                data: { session },
            } = await supabase.auth.getSession();

            if (!active) return;
            if (!session) setStaffId(null);
            if (!session && pathname !== "/admin/login") {
                router.push("/admin/login");
                setLoading(false);
                return;
            }

            if (session) {
                // Allow admins and moderators into the admin area
                const { data: roleRows, error } = await supabase
                    .from("user_roles")
                    .select("role")
                    .eq("user_id", session.user.id)
                    .in("role", ["admin", "moderator"]);

                if (!active) return;
                const roleList = roleRows?.map((r) => r.role) ?? [];
                const admin = roleList.includes("admin");
                setIsAdmin(admin);
                setStaffId(!error && roleList.length ? session.user.id : null);

                // Moderators can't view the revenue dashboard; bounce to reports.
                // (Middleware enforces this server-side; this covers client nav.)
                if (!admin && isAdminOnlyPath(pathname)) {
                    router.replace("/admin/sentence-reports");
                }

                if (error || roleList.length === 0) {
                    // Start Debug Block
                    setLoading(false);
                    return (
                        <div className="min-h-screen flex flex-col items-center justify-center bg-red-50 p-4">
                            <h1 className="text-2xl font-bold text-red-600 mb-4">Access Denied</h1>
                            <div className="bg-white p-6 rounded shadow max-w-lg w-full overflow-auto">
                                <p className="mb-2"><strong>User ID:</strong> {session.user.id}</p>
                                <p className="mb-2"><strong>Email:</strong> {session.user.email}</p>
                                <p className="mb-2"><strong>Database Error:</strong> {error?.message || "Role not found"}</p>
                                <p className="text-sm text-gray-500 mt-4">
                                    with this exact <strong>User ID</strong> and role <strong>&apos;admin&apos;</strong>.
                                </p>
                                <button
                                    onClick={() => window.location.reload()}
                                    className="mt-6 bg-blue-500 text-white px-4 py-2 rounded"
                                >
                                    Retry
                                </button>
                                <button
                                    onClick={async () => {
                                        await supabase.auth.signOut();
                                        router.push("/admin/login");
                                    }}
                                    className="mt-2 ml-2 text-gray-600 hover:text-black underline"
                                >
                                    Sign Out
                                </button>
                            </div>
                        </div>
                    );
                    // End Debug Block
                }
            }
            setLoading(false);
        };

        checkUser();
        return () => { active = false; };
    }, [router, pathname]);

    if (loading) {
        return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
    }

    // If on login page, don't show the admin sidebar
    if (pathname === "/admin/login") {
        return <>{children}</>;
    }

    return (
        <QueueCountsProvider staffId={staffId}>
        <div className="flex h-screen bg-gray-100">
            {/* Sidebar */}
            <aside
                className={`${collapsed ? 'w-20' : 'w-64'} shrink-0 bg-white shadow-md transition-all duration-300 flex flex-col`}
            >
                <div className="p-4 flex items-center justify-between border-b">
                    {!collapsed && <h1 className="text-xl font-bold text-gray-800 truncate">Admin</h1>}
                    <button
                        onClick={() => setCollapsed(!collapsed)}
                        className="p-2 rounded hover:bg-gray-100 text-gray-500 ml-auto"
                        title={collapsed ? "Expand" : "Collapse"}
                    >
                        {collapsed ? (
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M11.25 4.5l7.5 7.5-7.5 7.5m-6-15l7.5 7.5-7.5 7.5" />
                            </svg>
                        ) : (
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M18.75 19.5l-7.5-7.5 7.5-7.5m-6 15l-7.5-7.5 7.5-7.5" />
                            </svg>
                        )}
                    </button>
                </div>

                <nav className="mt-6 px-2 space-y-2 flex-grow overflow-y-auto">
                    {isAdmin && (
                        <NavItem
                            href="/admin/dashboard"
                            active={pathname === "/admin/dashboard"}
                            collapsed={collapsed}
                            icon={
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
                                </svg>
                            }
                            label="Dashboard"
                        />
                    )}
                    {isAdmin && (
                        <NavItem
                            href="/admin/acquisition"
                            active={pathname === "/admin/acquisition"}
                            collapsed={collapsed}
                            icon={<span aria-hidden="true" className="w-6 text-center">↗</span>}
                            label="Organic"
                        />
                    )}
                    {isAdmin && (
                        <NavItem
                            href="/admin/north-star"
                            active={pathname === "/admin/north-star"}
                            collapsed={collapsed}
                            icon={
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" />
                                </svg>
                            }
                            label="North Star"
                        />
                    )}
                    <NavItem
                        href="/admin/sentence-reports"
                        active={pathname === "/admin/sentence-reports"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
                            </svg>
                        }
                        label="Sentence Reports"
                    />
                    <NavItem
                        href="/admin/profile-photos"
                        active={pathname === "/admin/profile-photos"}
                        collapsed={collapsed}
                        icon={
                            <svg aria-hidden="true" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <circle cx="12" cy="12" r="9.25" />
                                <circle cx="12" cy="9" r="3" />
                                <path strokeLinecap="round" d="M5.5 18.5a7.5 7.5 0 0 1 13 0" />
                            </svg>
                        }
                        label="Profile photos"
                    />
                    <NavItem
                        href="/admin/character-reports"
                        active={pathname === "/admin/character-reports"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
                            </svg>
                        }
                        label="Character Reports"
                    />
                    <NavItem
                        href="/admin/analytics"
                        active={pathname === "/admin/analytics"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
                            </svg>
                        }
                        label="Analytics"
                    />
                    <NavItem
                        href="/admin/feedback"
                        active={pathname === "/admin/feedback"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 01.865-.501 48.172 48.172 0 003.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0012 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018z" />
                            </svg>
                        }
                        label="Feedback"
                    />
                    <NavItem
                        href="/admin/characters"
                        active={pathname === "/admin/characters"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25" />
                            </svg>
                        }
                        label="Characters"
                    />
                    <NavItem
                        href="/admin/decks"
                        active={pathname.startsWith("/admin/decks")}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 7.5l3 2.25-3 2.25m4.5 0h3m-9 8.25h13.5A2.25 2.25 0 0021 18V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v12a2.25 2.25 0 002.25 2.25z" />
                            </svg>
                        }
                        label="Decks"
                    />
                    <NavItem
                        href="/admin/paragraphs"
                        active={pathname === "/admin/paragraphs"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
                            </svg>
                        }
                        label="Paragraphs"
                    />
                    <NavItem
                        href="/admin/super-users"
                        active={pathname === "/admin/super-users"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.362 5.214A8.252 8.252 0 0112 21 8.25 8.25 0 016.038 7.048 8.287 8.287 0 009 9.6a8.983 8.983 0 013.361-6.867 8.21 8.21 0 003 2.48z" />
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 18a3.75 3.75 0 00.495-7.467 5.99 5.99 0 00-1.925 3.546 5.974 5.974 0 01-2.133-1A3.75 3.75 0 0012 18z" />
                            </svg>
                        }
                        label="Super Users"
                    />
                    <NavItem
                        href="/admin/user-base"
                        active={pathname === "/admin/user-base"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 5.25a3 3 0 013 3m3 0a6 6 0 01-7.029 5.912c-.563-.097-1.159.026-1.563.43L10.5 17.25H8.25v2.25H6v2.25H2.25v-2.818c0-.597.237-1.17.659-1.591l6.499-6.499c.404-.404.527-1 .43-1.563A6 6 0 1121.75 8.25z" />
                            </svg>
                        }
                        label="User Base"
                    />
                    <NavItem
                        href="/admin/deletion-requests"
                        active={pathname === "/admin/deletion-requests"}
                        collapsed={collapsed}
                        icon={
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                            </svg>
                        }
                        label="Deletion Requests"
                    />
                    <NavItem
                        href="/admin/daily-prompts"
                        active={pathname === "/admin/daily-prompts"}
                        collapsed={collapsed}
                        icon={<span aria-hidden="true" className="w-6 text-center text-xl">✎</span>}
                        label="Daily Prompts"
                    />
                    <NavItem
                        href="/admin/refunds"
                        active={pathname === "/admin/refunds"}
                        collapsed={collapsed}
                        icon={<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M9 14.25L4.5 9.75 9 5.25M4.5 9.75h9.75a5.25 5.25 0 010 10.5H12" /></svg>}
                        label="Refund"
                    />
                </nav>

                <div className="p-4 border-t">
                    <button
                        onClick={async () => {
                            await supabase.auth.signOut();
                            router.push("/admin/login");
                        }}
                        className={`w-full flex items-center ${collapsed ? 'justify-center' : 'px-4'} py-2 text-sm font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors`}
                        title="Sign Out"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
                        </svg>
                        {!collapsed && <span className="ml-3">Sign Out</span>}
                    </button>
                </div>
            </aside>

            {/* Main Content */}
            <main className="flex-1 overflow-y-auto p-8">
                {children}
            </main>
        </div>
        </QueueCountsProvider>
    );
}

function NavItem({ href, active, collapsed, icon, label }: { href: string; active: boolean; collapsed: boolean; icon: React.ReactNode; label: string }) {
    const count = countForTab(href, useQueueCounts());
    const description = count === undefined ? label : label + ", " + count + " open";
    return (
        <Link
            href={href}
            className={`relative flex items-center ${collapsed ? 'justify-center' : 'px-4'} py-2 rounded-lg text-sm font-medium transition-colors ${active
                ? "bg-primary/10 text-primary"
                : "text-gray-600 hover:bg-gray-50"
                }`}
            aria-label={description}
            title={count !== undefined || collapsed ? description : undefined}
        >
            {icon}
            {!collapsed && <span className="ml-3 mr-1">{label}</span>}
            {count !== undefined && (
                <span aria-hidden="true" className={`inline-flex shrink-0 justify-center rounded-full font-semibold tabular-nums ${
                    collapsed ? "absolute right-0 top-0 min-w-4 px-1 text-[10px] leading-4 ring-1 ring-white"
                        : "ml-auto min-w-5 px-1.5 text-xs leading-5"
                } ${count ? "bg-blue-700 text-white" : "bg-gray-100 text-gray-600"}`}>
                    {count}
                </span>
            )}
        </Link>
    );
}

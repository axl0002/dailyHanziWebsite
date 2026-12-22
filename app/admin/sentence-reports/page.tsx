"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import {
    dailyReadingIssueLabel,
    dailyReadingReportColumns,
    dailyReadingReportContext,
    type DailyReadingKind,
    type DailyReadingReport,
} from "@/lib/daily-reading-reports";
import CharacterEditModal, { Character } from "../components/CharacterEditModal";
import { refreshQueueCounts, useQueueCounts } from "../components/queue-counts";

type SentenceReport = {
    id: string;
    created_at: string;
    user_id: string;
    character_id: string | null;
    character_content: string;
    sentence_chinese: string;
    sentence_pinyin: string;
    sentence_english: string;
    issue_type: string;
    reading?: DailyReadingReport;
    characters: {
        pinyin: string;
        meaning: string;
        category: string;
    } | null;
};

type SortField = "created_at" | "character_content" | "issue_type";
type ReportSource = "example" | DailyReadingKind;

const dailyReportPageSize = 50;

const reportSources = [
    ["example", "Example Sentences", "examples"],
    ["sentence", "Daily Sentences", "sentences"],
    ["story", "Daily Stories", "stories"],
] as const;
type SortOrder = 'asc' | 'desc';

type ReportingUser = {
    email: string | null;
    timezone: string | null;
};

export default function SentenceReportsPage() {
    const counts = useQueueCounts();
    const [source, setSource] = useState<ReportSource>("example");
    const [reports, setReports] = useState<SentenceReport[]>([]);
    const [usersById, setUsersById] = useState<Record<string, ReportingUser>>({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [page, setPage] = useState(0);
    const [hasNextPage, setHasNextPage] = useState(false);

    // Sorting
    const [sortField, setSortField] = useState<SortField>('created_at');
    const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

    // Column Visibility
    const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>({
        user: false,
        character: true,
        category: true,
        sentence: true,
        issue_type: true,
        created_at: false,
        actions: true,
    });

    // Editing
    const [editingCharacter, setEditingCharacter] = useState<Character | null>(null);
    const [showModal, setShowModal] = useState(false);

    // Audio playback
    const [audioByChinese, setAudioByChinese] = useState<Record<string, string | null>>({});
    const [playingReportId, setPlayingReportId] = useState<string | null>(null);
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const requestId = useRef(0);
    const deleting = useRef(new Set<string>());

    const fetchReports = useCallback(async (signal = new AbortController().signal) => {
        const request = ++requestId.current;
        const current = () => request === requestId.current && !signal.aborted;
        setLoading(true);
        setError(null);
        try {
            const ascending = sortOrder === "asc";
            let loadedReports: SentenceReport[];
            if (source === "example") {
                const { data, error } = await supabase
                    .from("sentence_reports")
                    .select("*, characters(pinyin, meaning, category)")
                    .order(sortField, { ascending })
                    .abortSignal(signal);
                if (error) throw error;
                loadedReports = data || [];
            } else {
                const offset = page * dailyReportPageSize;
                const { data, error } = await supabase
                    .from("daily_reading_reports")
                    .select(dailyReadingReportColumns)
                    .eq("kind", source)
                    .order(sortField === "character_content" ? "created_at" : sortField, { ascending })
                    .order("id")
                    .range(offset, offset + dailyReportPageSize)
                    .abortSignal(signal);
                if (error) throw error;
                if (!current()) return;
                const pageRows = data ?? [];
                if (page > 0 && pageRows.length === 0) {
                    setPage(page - 1);
                    return;
                }
                setHasNextPage(pageRows.length > dailyReportPageSize);
                loadedReports = pageRows.slice(0, dailyReportPageSize).map((reading: DailyReadingReport) => ({
                    id: reading.id,
                    created_at: reading.created_at,
                    user_id: reading.user_id,
                    character_id: null,
                    character_content: "",
                    sentence_chinese: reading.chinese,
                    sentence_pinyin: reading.pinyin,
                    sentence_english: reading.english,
                    issue_type: dailyReadingIssueLabel(reading.kind, reading.issue_type),
                    characters: null,
                    reading,
                }));
            }
            if (!current()) return;

            const userIds = Array.from(
                new Set(
                    loadedReports
                        .map((r: SentenceReport) => r.user_id)
                        .filter((id: string | null | undefined): id is string => !!id)
                )
            );

            if (userIds.length > 0) {
                const { data: profileData, error: profileError } = await supabase
                    .from("profiles")
                    .select("id, email, timezone")
                    .in("id", userIds)
                    .abortSignal(signal);

                if (profileError) throw profileError;

                const userMap: Record<string, ReportingUser> = {};
                for (const p of profileData || []) {
                    userMap[p.id] = { email: p.email ?? null, timezone: p.timezone ?? null };
                }
                if (current()) setUsersById(userMap);
            } else {
                if (current()) setUsersById({});
            }

            if (!current()) return;
            const uniqueChinese = source === "example" ? Array.from(
                new Set(
                    loadedReports
                        .map((r: SentenceReport) => r.sentence_chinese)
                        .filter((c: string | null | undefined): c is string => !!c)
                )
            ) : [];

            if (uniqueChinese.length > 0) {
                // A report stores whichever script the user was viewing, so the
                // reported text may be the simplified (`chinese`) OR the traditional
                // (`traditional`) form of an example sentence. Match against both
                // columns and key the audio map by both forms, so the lookup by
                // report.sentence_chinese resolves regardless of which the reporter saw.
                const [bySimplified, byTraditional] = await Promise.all([
                    supabase
                        .from("example_sentences")
                        .select("chinese, traditional, audio_url")
                        .in("chinese", uniqueChinese)
                        .abortSignal(signal),
                    supabase
                        .from("example_sentences")
                        .select("chinese, traditional, audio_url")
                        .in("traditional", uniqueChinese)
                        .abortSignal(signal),
                ]);

                if (bySimplified.error) throw bySimplified.error;
                if (byTraditional.error) throw byTraditional.error;

                const map: Record<string, string | null> = {};
                for (const s of [...(bySimplified.data || []), ...(byTraditional.data || [])]) {
                    if (s.chinese) map[s.chinese] = s.audio_url ?? null;
                    if (s.traditional) map[s.traditional] = s.audio_url ?? null;
                }
                if (current()) setAudioByChinese(map);
            } else {
                if (current()) setAudioByChinese({});
            }
            if (current()) setReports(loadedReports);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message
                : (err as { message?: string })?.message || "Unknown error";
            if (current()) setError(message);
        } finally {
            if (current()) setLoading(false);
        }
    }, [source, sortField, sortOrder, page]);

    const stopAudio = () => {
        audioRef.current?.pause();
        audioRef.current = null;
        setPlayingReportId(null);
    };

    const handlePlayAudio = (reportId: string, audioUrl: string | null | undefined) => {
        const wasPlaying = playingReportId === reportId;
        if (!audioUrl) return;
        stopAudio();
        if (wasPlaying) return;

        const audio = new Audio(audioUrl);
        audioRef.current = audio;
        setPlayingReportId(reportId);
        const finish = () => {
            if (audioRef.current !== audio) return;
            audioRef.current = null;
            setPlayingReportId(null);
        };
        audio.addEventListener("ended", finish);
        audio.addEventListener("error", finish);
        audio.play().catch(finish);
    };

    useEffect(() => {
        return () => {
            if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        void fetchReports(controller.signal);
        return () => controller.abort();
    }, [fetchReports]);

    const changeSource = (next: ReportSource) => {
        if (source === next) return;
        requestId.current++;
        stopAudio();
        setReports([]);
        setPage(0);
        setHasNextPage(false);
        setLoading(true);
        if (sortField === "character_content") {
            setSortField("created_at");
            setSortOrder("desc");
        }
        setSource(next);
    };

    const handleSort = (field: SortField) => {
        stopAudio();
        setPage(0);
        if (sortField === field) {
            setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
        } else {
            setSortField(field);
            setSortOrder('asc');
        }
    };

    const toggleColumn = (key: string) => {
        setVisibleColumns(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const handleEditClick = async (characterId: string | null) => {
        if (!characterId) return;
        try {
            const { data, error } = await supabase
                .from("characters")
                .select("*")
                .eq("id", characterId)
                .single();

            if (error) throw error;
            if (data) {
                setEditingCharacter(data);
                setShowModal(true);
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "Unknown error";
            alert("Error fetching character details: " + message);
        }
    };

    const handleDeleteCharacter = async (characterId: string | null, characterContent: string) => {
        if (!characterId) return;
        if (!window.confirm(`Are you sure you want to delete the CHARACTER "${characterContent}"? \n\n⚠️ This will delete the character AND this report.\n⚠️ This action cannot be undone.`)) {
            return;
        }

        try {
            // Database is set to CASCADE delete related reports automatically
            const { data, error } = await supabase
                .from("characters")
                .delete()
                .eq("id", characterId)
                .select("id")
                .maybeSingle();

            if (error) throw new Error(error.message);
            if (!data) throw new Error("This character is no longer available.");
            refreshQueueCounts();

            alert("Character and associated reports deleted successfully.");

            // Remove reports associated with this character from the view
            setReports(prev => prev.filter(r => r.character_id !== characterId));
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : "Unknown error";
            alert("Error deleting char: " + message);
        }
    };

    const handleDeleteReport = async (report: SentenceReport) => {
        const key = `${report.reading?.kind ?? "example"}:${report.id}`;
        if (deleting.current.has(key)) return;
        const confirmMessage = report.reading
            ? "Delete this report from the queue?"
            : "Are you sure you want to delete ONLY this report? The character will remain unchanged.";
        if (!window.confirm(confirmMessage)) return;

        deleting.current.add(key);
        const request = requestId.current;
        try {
            const { data, error } = await supabase
                .from(report.reading ? "daily_reading_reports" : "sentence_reports")
                .delete()
                .eq("id", report.id)
                .select("id")
                .maybeSingle();

            if (error) throw new Error(error.message);
            if (!data) throw new Error("This report is no longer available.");
            refreshQueueCounts();
            if (request !== requestId.current) return;

            if (playingReportId === report.id) stopAudio();
            alert("Report deleted successfully.");
            if (report.reading) {
                void fetchReports();
            } else {
                setReports(prev => prev.filter(r => r.id !== report.id));
            }
        } catch (err: unknown) {
            if (request !== requestId.current) return;
            const message = err instanceof Error ? err.message : "Unknown error";
            alert("Error deleting report: " + message);
        } finally {
            deleting.current.delete(key);
        }
    };

    const handleCloseModal = () => {
        setEditingCharacter(null);
        setShowModal(false);
    };

    const handleSave = () => {
        handleCloseModal();
        // Optionally refresh reports if character data is shown there?
        // The report stores static snapshots of some data usually, but here character_content might be dynamic if joined, 
        // but report schema has it as a field.
        // If we edited the character, the report might still show old data unless we refetch or unless report joins.
        // Given the report has `character_content` field, it's likely a snapshot or view.
        // For now, just close modal.
        fetchReports();
    };

    const isExample = source === "example";

    return (
        <div>
            <h1 className="text-2xl font-bold mb-6">Sentence Reports</h1>
            <div className="flex flex-wrap gap-2 mb-4" aria-label="Report source">
                {reportSources.map(([value, label, countKey]) => (
                    <button
                        key={value}
                        type="button"
                        aria-pressed={source === value}
                        onClick={() => changeSource(value)}
                        className={`px-3 py-2 rounded-md text-sm border ${source === value
                            ? "bg-black text-white border-black"
                            : "bg-white text-gray-700 border-gray-200 hover:border-gray-400"}`}
                    >
                        {label}{counts[countKey] !== undefined && ` (${counts[countKey]})`}
                    </button>
                ))}
            </div>

            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
                {/* Column Toggles */}
                <div className="flex flex-wrap gap-2 items-center justify-end w-full">
                    <span className="text-xs text-gray-500 mr-1 font-semibold uppercase tracking-wide">Columns:</span>
                    {Object.keys(visibleColumns).filter(key => isExample || key !== "category").map(key => (
                        <button
                            key={key}
                            onClick={() => toggleColumn(key)}
                            className={`px-3 py-1 text-xs font-medium rounded-full border transition-all capitalize ${visibleColumns[key]
                                ? "bg-black text-white border-black shadow-sm"
                                : "bg-white text-gray-400 border-gray-200 hover:border-gray-300 hover:text-gray-600"
                                }`}
                        >
                            {!isExample && key === "character" ? "source" : key.replace('_', ' ')}
                        </button>
                    ))}
                </div>
            </div>

            {loading ? <div className="p-6" role="status">Loading reports...</div>
                : error ? <div className="p-6 text-red-500" role="alert">
                    <p>Error: {error}</p>
                    <button type="button" className="mt-2 underline" onClick={() => void fetchReports()}>
                        Retry
                    </button>
                </div>
                : <div className="bg-white shadow-md rounded-lg overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50">
                        <tr>
                            {visibleColumns.user && (
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                                    User
                                </th>
                            )}
                            {visibleColumns.character && (
                                <th onClick={isExample ? () => handleSort("character_content") : undefined}
                                    className={`px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider ${isExample ? "cursor-pointer hover:bg-gray-100" : ""}`}>
                                    {isExample ? "Character" : "Source"} {isExample && sortField === "character_content" && (sortOrder === "asc" ? "↑" : "↓")}
                                </th>
                            )}
                            {isExample && visibleColumns.category && (
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                                    Category
                                </th>
                            )}
                            {visibleColumns.sentence && (
                                <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                                    {source === "story" ? "Reported Story" : "Reported Sentence"}
                                </th>
                            )}
                            {visibleColumns.issue_type && (
                                <th onClick={() => handleSort('issue_type')} className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100">
                                    Issue Type {sortField === 'issue_type' && (sortOrder === 'asc' ? '↑' : '↓')}
                                </th>
                            )}
                            {visibleColumns.created_at && (
                                <th onClick={() => handleSort('created_at')} className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider cursor-pointer hover:bg-gray-100">
                                    Created At {sortField === 'created_at' && (sortOrder === 'asc' ? '↑' : '↓')}
                                </th>
                            )}
                            {visibleColumns.actions && (
                                <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">
                                    Actions
                                </th>
                            )}
                        </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                        {reports.map((report) => (
                            <tr key={report.id}>
                                {visibleColumns.user && (
                                    <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                                        {report.user_id ? (
                                            <div className="flex flex-col">
                                                <span className="text-gray-800">{usersById[report.user_id]?.email || 'Unknown email'}</span>
                                                <span className="text-xs text-gray-500">{usersById[report.user_id]?.timezone || 'No timezone'}</span>
                                                <span className="text-xs text-gray-400 font-mono mt-1">ID: {report.user_id}</span>
                                            </div>
                                        ) : (
                                            <span className="text-gray-400">N/A</span>
                                        )}
                                    </td>
                                )}
                                {visibleColumns.character && (
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        {report.reading ? (
                                            <span className="text-sm text-gray-600">{dailyReadingReportContext(report.reading)}</span>
                                        ) : <div className="flex flex-col">
                                            <span className="text-lg font-bold text-gray-900">{report.character_content}</span>
                                            {report.characters && (
                                                <>
                                                    <span className="text-sm text-gray-600">{report.characters.pinyin}</span>
                                                    <span className="text-xs text-gray-500 max-w-[150px] truncate" title={report.characters.meaning}>
                                                        {report.characters.meaning}
                                                    </span>
                                                </>
                                            )}
                                            <span className="text-xs text-gray-400 font-mono mt-1">ID: {report.character_id}</span>
                                        </div>}
                                    </td>
                                )}
                                {isExample && visibleColumns.category && (
                                    <td className="px-6 py-4 whitespace-nowrap">
                                        {report.characters?.category && (
                                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
                                                {report.characters.category}
                                            </span>
                                        )}
                                    </td>
                                )}
                                {visibleColumns.sentence && (
                                    <td className="px-6 py-4 text-sm text-gray-500 max-w-[400px]">
                                        <div className="space-y-1">
                                            {report.reading?.title && <div className="font-bold text-gray-900">{report.reading.title}</div>}
                                            <div className="flex items-center gap-2">
                                                <span className="font-semibold text-gray-800">{report.sentence_chinese}</span>
                                                {(() => {
                                                    const audioUrl = report.reading
                                                        ? report.reading.audio_url
                                                        : audioByChinese[report.sentence_chinese];
                                                    return (
                                                        <button
                                                            type="button"
                                                            onClick={() => handlePlayAudio(report.id, audioUrl)}
                                                            disabled={!audioUrl}
                                                            title={audioUrl ? "Play audio" : "No audio available"}
                                                            className="shrink-0 px-1.5 py-1 rounded-md border bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center"
                                                        >
                                                            {playingReportId === report.id ? (
                                                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5 text-gray-700">
                                                                    <path d="M5.5 3.5A1.5 1.5 0 017 5v10a1.5 1.5 0 01-3 0V5a1.5 1.5 0 011.5-1.5zM13 3.5A1.5 1.5 0 0114.5 5v10a1.5 1.5 0 01-3 0V5A1.5 1.5 0 0113 3.5z" />
                                                                </svg>
                                                            ) : (
                                                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5 text-gray-700">
                                                                    <path d="M6.3 2.84A1 1 0 004.8 3.7v12.6a1 1 0 001.5.86l11-6.3a1 1 0 000-1.72l-11-6.3z" />
                                                                </svg>
                                                            )}
                                                        </button>
                                                    );
                                                })()}
                                            </div>
                                            <div className="italic text-gray-600">{report.sentence_pinyin}</div>
                                            <div className="text-gray-500">{report.sentence_english}</div>
                                        </div>
                                    </td>
                                )}
                                {visibleColumns.issue_type && (
                                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-700">
                                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${report.issue_type === 'error' ? 'bg-red-100 text-red-800' :
                                            report.issue_type === 'suggestion' ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-800'
                                            }`}>
                                            {report.issue_type}
                                        </span>
                                    </td>
                                )}
                                {visibleColumns.created_at && (
                                    <td className="px-6 py-4 whitespace-nowrap text-xs text-gray-500">
                                        {new Date(report.created_at).toLocaleString()}
                                    </td>
                                )}
                                {visibleColumns.actions && (
                                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                                        <div className="flex flex-col gap-2 items-end">
                                            {report.character_id && (
                                                <button
                                                    onClick={() => handleEditClick(report.character_id)}
                                                    className="text-indigo-600 hover:text-indigo-900"
                                                >
                                                    Edit Character
                                                </button>
                                            )}
                                            <button
                                                onClick={() => handleDeleteReport(report)}
                                                className="text-gray-600 hover:text-gray-900"
                                            >
                                                Delete Report
                                            </button>
                                            {report.character_id && (
                                                <button
                                                    onClick={() => handleDeleteCharacter(report.character_id, report.character_content)}
                                                    className="text-red-600 hover:text-red-900 font-semibold"
                                                >
                                                    Delete Char
                                                </button>
                                            )}
                                        </div>
                                    </td>
                                )}
                            </tr>
                        ))}
                        {reports.length === 0 && (
                            <tr>
                                <td colSpan={6} className="px-6 py-4 text-center text-sm text-gray-500">
                                    No reports found.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            }

            {!isExample && !error && (page > 0 || hasNextPage) && (
                <nav aria-label="Daily reading report pages" className="mt-4 flex items-center justify-end gap-4 text-sm">
                    <button type="button" disabled={loading || page === 0}
                        onClick={() => { stopAudio(); setPage(page - 1); }}
                        className="px-3 py-1 rounded-md border disabled:opacity-40">Previous</button>
                    <span>Page {page + 1}</span>
                    <button type="button" disabled={loading || !hasNextPage}
                        onClick={() => { stopAudio(); setPage(page + 1); }}
                        className="px-3 py-1 rounded-md border disabled:opacity-40">Next</button>
                </nav>
            )}

            {/* Edit Modal */}
            {showModal && editingCharacter && (
                <CharacterEditModal
                    character={editingCharacter}
                    onClose={handleCloseModal}
                    onSave={handleSave}
                />
            )}
        </div>
    );
}

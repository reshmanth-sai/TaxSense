import React, { useState, useEffect, useMemo, useCallback, lazy, Suspense, useRef, useSyncExternalStore } from 'react';
import CountUp from './components/CountUp';
import { motion, AnimatePresence } from 'motion/react';
import { TaxData } from './types';
import { TAX_CONFIG } from './config';
import { buildTaxData, calculateTax, formatINR } from './utils/taxCalculator';
const DeductionCard = lazy(() => import('./components/DeductionCard'));
const RegimeComparison = lazy(() => import('./components/RegimeComparison'));
const ExtractionConfirm = lazy(() => import('./components/ExtractionConfirm'));
const FilingGuide = lazy(() => import('./components/FilingGuide'));
const DocumentVault = lazy(() => import('./components/DocumentVault'));
const CapitalGainsUpload = lazy(() => import('./components/CapitalGainsUpload'));
const AICopilot = lazy(() => import('./components/copilot/AICopilot').then(m => ({ default: m.AICopilot })));
const HistoryArchive = lazy(() => import('./components/HistoryArchive'));
// SmartDocumentChecklist, VisualTaxBreakdown, CTCEfficiencyScorecard,
// FamilyProfileSwitcher and FilingDeadlineBar were imported here but never
// referenced anywhere in this file -- removed rather than lazy-loaded.
//
// The rest are lazy: this file's very first render, when currentStep === 'HOME',
// returns <LandingPage/> and nothing else (see the early return below). Every
// component here only ever mounts after that branch, but a static import still
// ships its module in the landing page's own bundle regardless of which branch
// runs -- that's the entire authenticated dashboard shell downloaded by a
// visitor who never gets past the hero.
const WhatIfSimulatorModal = lazy(() => import('./components/WhatIfSimulatorModal').then(m => ({ default: m.WhatIfSimulatorModal })));
const DashboardCommandCenter = lazy(() => import('./components/dashboard/DashboardCommandCenter').then(m => ({ default: m.DashboardCommandCenter })));
const PDFComputationExporter = lazy(() => import('./components/export/PDFComputationExporter').then(m => ({ default: m.PDFComputationExporter })));
const CommandPalette = lazy(() => import('./components/CommandPalette').then(m => ({ default: m.CommandPalette })));
import { useTaxStore, useTaxStoreHydrated, UserProfile } from './store/useTaxStore';
import { useSessionTimeout } from './hooks/useSessionTimeout';
import { useNavigate, useLocation } from 'react-router-dom';
import { pathForStep, stepForPath, HOME_PATH } from './routes/stepRoutes';
import { NotFoundPage } from './components/NotFoundPage';
import {
  DashboardCard,
  SectionHeader,
  StatusBadge,
  ProgressWidget,
  RecommendationCard,
  AlertCard,
  MetricCard,
  TimelineItem,
  LedgerRow,
  PrimaryButton,
  SecondaryButton,
  DocumentPreviewModal,
  CopilotDetailsDrawer
} from './components/dashboard/DashboardComponents';
import LandingPage from './components/LandingPage';
// WorkspaceSelection and Sidebar are the first two screens after the
// landing page, but neither is needed for a visitor who never gets past
// LandingPage -- lazy like everything else behind the Suspense boundary
// below, rather than shipping in the pre-paint chunk.
const WorkspaceSelection = lazy(() => import('./components/WorkspaceSelection'));
const Sidebar = lazy(() => import('./components/sidebar/Sidebar').then(m => ({ default: m.Sidebar })));
import { GoogleAuthService } from './services/GoogleAuthService';
import { LOGOUT_TIMEOUT_MS, SESSION_EXPIRED_MESSAGE, SessionService, type CloudWorkspaceResponse } from './services/SessionService';
import {
  type CloudSyncStatus,
  createDebouncedCloudAutosaveController,
  deleteSavedWorkspace,
  hasWork,
  syncAuthenticatedCloudWorkspace,
  workspaceSnapshot,
} from './services/CloudWorkspaceSync';
import { SignInConflictDialog } from './components/SignInConflictDialog';
import { SignOutPendingDialog } from './components/SignOutPendingDialog';
import { getLogoutStatus, isLogoutUnresolved, setLogoutStatus, subscribeLogoutStatus } from './services/logoutState';
const AuditPanel = lazy(() => import('./components/vault/VaultComponents').then(m => ({ default: m.AuditPanel })));
const RecommendationsPanel = lazy(() => import('./components/vault/VaultComponents').then(m => ({ default: m.RecommendationsPanel })));
const FilingWorkspacePanel = lazy(() => import('./components/vault/VaultComponents').then(m => ({ default: m.FilingWorkspacePanel })));
import { useSidebarStore } from './components/sidebar/useSidebarStore';

import {
  Lock,
  SlidersHorizontal,
  Calculator,
  BookOpen,
  RotateCcw,
  ListTodo,
  TrendingUp,
  Info,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  LayoutDashboard,
  FileUp,
  BrainCircuit,
  Award,
  History,
  Settings,
  ChevronDown,
  LogOut,
  RefreshCw,
  FolderOpen,
  ArrowRight,
  CheckCircle,
  HelpCircle,
  FileText,
  KeyRound,
  Download,
  Printer,
  ShieldCheck,
  Send,
  X,
  Bot,
  User,
  Plus,
  Minus,
  AlertCircle,
  Cpu,
  Menu
} from 'lucide-react';

const ParamInfo: React.FC<{ text: string }> = ({ text }) => {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <div className="relative inline-flex items-center ml-1 z-30 group">
      <button
        type="button"
        onMouseEnter={() => setIsOpen(true)}
        onMouseLeave={() => setIsOpen(false)}
        onClick={() => setIsOpen(!isOpen)}
        className="text-slate-400 hover:text-slate-350 focus:outline-none cursor-pointer p-0.5 inline-flex items-center align-middle"
        title={text}
      >
        <Info className="h-3.5 w-3.5 inline text-slate-400 hover:text-blue-400 transition-colors" />
      </button>
      {isOpen && (
        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-56 p-2.5 bg-slate-900 border border-slate-800 text-white text-[10px] font-medium rounded-lg shadow-xl leading-normal text-left z-50 pointer-events-none transition-all">
          <div className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-slate-900" />
          {text}
        </div>
      )}
    </div>
  );
};



const dashboardVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.12,
      delayChildren: 0.05
    }
  }
};

const dashboardItemVariants = {
  hidden: { opacity: 0, y: 15, scale: 0.98 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      type: "spring" as const,
      stiffness: 380,
      damping: 30
    }
  }
};

export default function App() {
  const hydrated = useTaxStoreHydrated();
  const [isFilingGuideOpen, setIsFilingGuideOpen] = useState(false);
  const activeStep = useTaxStore((state) => state.activeStep);
  const setActiveStep = useTaxStore((state) => state.setActiveStep);

  const navigate = useNavigate();
  const location = useLocation();
  const isNotFound = location.pathname !== HOME_PATH && stepForPath(location.pathname) === null;

  // Single choke point for every "go to step N" call in the app. Most real
  // navigation call sites across App.tsx and its children funnel through
  // either this function (via the onNavigateStep/setActiveStep props) or a
  // direct call inside App.tsx itself -- so wrapping it here, plus updating
  // every direct call site, is enough to make every one of them a real
  // navigation, with no changes needed in Sidebar, CommandPalette,
  // HistoryArchive, VaultComponents, DashboardCommandCenter,
  // AIFilingReadinessEngine, or SearchModal. RegimeComparison.tsx and
  // SmartDocumentChecklist.tsx are the exception: they pull setActiveStep
  // directly from useTaxStore rather than receiving it as a prop from
  // here, so each wraps the store's setActiveStep with its own local
  // navigate(pathForStep(...)) call, mirroring this function's logic.
  const navigateToStep = useCallback((step: number) => {
    setActiveStep(step);
    const path = pathForStep(step);
    if (path !== window.location.pathname) navigate(path);
  }, [setActiveStep, navigate]);
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [authEmail, setAuthEmail] = useState('guest@taxsense.in');
  const [authPassword, setAuthPassword] = useState('••••••••••••');
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const isSidebarCollapsed = useSidebarStore((state) => state.isCollapsed);
  const sidebarBehavior = useSidebarStore((state) => state.sidebarBehavior);
  const setSidebarBehavior = useSidebarStore((state) => state.setSidebarBehavior);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isDeletingSavedData, setIsDeletingSavedData] = useState(false);
  const [isWhatIfOpen, setIsWhatIfOpen] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  // Global ⌘K / Ctrl+K keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
  const [aiModel, setAiModel] = useState(() => localStorage.getItem('taxsense_ai_model') || 'Gemini 1.5 Pro');
  const [aiTemperature, setAiTemperature] = useState(() => Number(localStorage.getItem('taxsense_ai_temp')) || 0.7);
  const [complianceYear, setComplianceYear] = useState(() => localStorage.getItem('taxsense_compliance_year') || 'AY 2026-27 (New regime focus)');

  const handleLoadPreset = (profileType: 'developer' | 'freelancer' | 'executive') => {
    if (profileType === 'developer') {
      setIncomeProfile({
        grossSalary: 1450000,
        basicSalary: 580000,
        hraReceived: 240000,
        otherIncome: 45000,
        employeeName: '',
        employerName: '',
        pan: '',
        pfContribution: 72000,
        stcg: 12000,
        ltcg: 35000
      });
      updateDeduction('80C', 150000);
      updateDeduction('80D', 25000);
      updateDeduction('HRA exemption', 120000);
      updateDeduction('section24b', 0);
    } else if (profileType === 'freelancer') {
      setIncomeProfile({
        grossSalary: 750000,
        basicSalary: 300000,
        hraReceived: 0,
        otherIncome: 12000,
        employeeName: 'Rajesh Patel',
        employerName: 'Freelance IT Services',
        pan: 'RP*****88A',
        pfContribution: 0,
        stcg: 0,
        ltcg: 0
      });
      updateDeduction('80C', 50000);
      updateDeduction('80D', 0);
      updateDeduction('HRA exemption', 0);
      updateDeduction('section24b', 0);
    } else if (profileType === 'executive') {
      setIncomeProfile({
        grossSalary: 4500000,
        basicSalary: 1800000,
        hraReceived: 600000,
        otherIncome: 180000,
        employeeName: 'Ananya Sharma',
        employerName: 'Global Finance Corp',
        pan: 'AS*****45D',
        pfContribution: 150000,
        stcg: 150000,
        ltcg: 450000
      });
      updateDeduction('80C', 150000);
      updateDeduction('80D', 50000);
      updateDeduction('HRA exemption', 300000);
      updateDeduction('section24b', 200000);
    }
    showToast(`Loaded ${profileType} preset profile. Slabs recalculated.`, 'success');
  };
  const [isCopilotExpanded, setIsCopilotExpanded] = useState(false);
  const [activePreviewDoc, setActivePreviewDoc] = useState<any>(null);
  const [isGuestSessionExpanded, setIsGuestSessionExpanded] = useState(false);
  const [showSaveProgressModal, setShowSaveProgressModal] = useState(false);
  const [guidedFilingStep, setGuidedFilingStep] = useState(1);
  const [showCelebration, setShowCelebration] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState('ALL');
  const [sessionTimeLeft, setSessionTimeLeft] = useState(900);

  // Form 16 extraction UI state
  const [extractedData, setExtractedData] = useState<Partial<TaxData> | null>(null);
  const [isExtracting, setIsExtracting] = useState(false);
  const [showConfirmScreen, setShowConfirmScreen] = useState(false);

  // Manual Paste code drawer state
  const [showPasteArea, setShowPasteArea] = useState(false);
  const [manualRawText, setManualRawText] = useState('');
  const [isPasteProcessing, setIsPasteProcessing] = useState(false);

  // Zustand Store variables
  const filingHistory = useTaxStore((state) => state.filingHistory) || [];
  const addFilingHistory = useTaxStore((state) => state.addFilingHistory);
  const clearFilingHistory = useTaxStore((state) => state.clearFilingHistory);
  const incomeProfile = useTaxStore((state) => state.incomeProfile);
  const confirmedDeductions = useTaxStore((state) => state.confirmedDeductions);
  const setIncomeProfile = useTaxStore((state) => state.setIncomeProfile);
  const updateDeduction = useTaxStore((state) => state.updateDeduction);
  const addChatMessage = useTaxStore((state) => state.addChatMessage);
  const setIsStoreExtracting = useTaxStore((state) => state.setIsExtracting);
  const clearSession = useTaxStore((state) => state.clearSession);
  const purgeSession = useTaxStore((state) => state.purgeSession);
  const user = useTaxStore((state) => state.user);
  const authMode = useTaxStore((state) => state.authMode);
  const setUser = useTaxStore((state) => state.setUser);
  const setAuthMode = useTaxStore((state) => state.setAuthMode);
  const logoutStatus = useSyncExternalStore(subscribeLogoutStatus, getLogoutStatus);
  const [isSigningOut, setIsSigningOut] = useState(false);

  // Clear guest working session after 30 minutes of inactivity.
  // Authenticated Google sessions persist server-side until explicit logout.
  // A signed-in user still in GUEST mode has work waiting to be saved: never expire it.
  useSessionTimeout(30 * 60 * 1000, authMode === 'GUEST' && !user);
  const hydrateCloudWorkspace = useTaxStore((state) => state.hydrateCloudWorkspace);
  const startGuestWorkspace = useTaxStore((state) => state.startGuestWorkspace);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [autosaveError, setAutosaveError] = useState<string | null>(null);
  const [cloudConflict, setCloudConflict] = useState<CloudWorkspaceResponse | null>(null);
  const [isConflictDialogOpen, setIsConflictDialogOpen] = useState(false);
  const syncRunRef = useRef(0);
  const cloudSyncStatusRef = useRef<CloudSyncStatus>('idle');

  const updateCloudSyncStatus = useCallback((next: CloudSyncStatus) => {
    cloudSyncStatusRef.current = next;
    setCloudSyncStatus(next);
  }, []);
  const chatHistory = useTaxStore((state) => state.chatHistory);
  const uploadedFiles = useTaxStore((state) => state.uploadedFiles) || [];
  const taxProfiles = useTaxStore((state) => state.taxProfiles);
  const activeProfileId = useTaxStore((state) => state.activeProfileId);
  const isBackgroundProcessing = useTaxStore((state) => state.isBackgroundProcessing);
  const backgroundProgress = useTaxStore((state) => state.backgroundProgress);
  const backgroundStatusMessage = useTaxStore((state) => state.backgroundStatusMessage);
  const formType = useTaxStore((state) => state.formType);
  const setFormType = useTaxStore((state) => state.setFormType);
  const multiHouse = useTaxStore((state) => state.multiHouse);
  const setMultiHouse = useTaxStore((state) => state.setMultiHouse);
  const foreignAssets = useTaxStore((state) => state.foreignAssets);
  const setForeignAssets = useTaxStore((state) => state.setForeignAssets);
  const currentStep = useTaxStore((state) => state.currentStep);
  const isPrivacyBlurred = useTaxStore((state) => state.isPrivacyBlurred);
  const setStep = useTaxStore((state) => state.setStep);

  // Reverse direction of navigateToStep: when the URL changes because of
  // browser back/forward, a typed-in URL, or a page refresh, sync the
  // store so the existing {activeStep === N && (...)} rendering picks the
  // right screen. This is what actually fixes "no back button" and "no
  // refresh-safety" -- navigateToStep alone only fixes forward navigation.
  //
  // setActiveStep() writes BOTH activeStep and currentStep via its own
  // internal stepMap (see useTaxStore.ts), while setStep() writes only
  // currentStep. On the HOME branch we need currentStep === 'HOME', which
  // setActiveStep(2) alone would not produce (its stepMap maps 2 ->
  // 'LANDING') -- so call setActiveStep(2) FIRST to reset activeStep, then
  // setStep('HOME') SECOND so 'HOME' wins as the final currentStep value.
  // Both calls are unconditional (no `if (x !== y)` guards): guarding on
  // the current closure's `currentStep`/`activeStep` reads stale
  // pre-effect values and can silently skip a write that's actually still
  // needed (e.g. activeStep already matches but currentStep is stale from
  // a prior bad state) -- these are cheap synchronous store writes, so
  // there's no cost to always performing them, and neither branch calls
  // navigate() for the path it's reacting to, so there's no navigation
  // loop risk.
  useEffect(() => {
    if (!hydrated || !sessionChecked || logoutStatus !== 'idle') return; // wait for storage, the server session check and any unfinished sign-out
    if (location.pathname === HOME_PATH) {
      setActiveStep(2);
      setStep('HOME');
      return;
    }
    const match = stepForPath(location.pathname);
    if (!match) {
      return;
    }
    if (match.activeStep >= 3 && authMode === null) {
      navigate(`/start?redirect=${encodeURIComponent(location.pathname)}`, { replace: true });
      return;
    }
    setActiveStep(match.activeStep);
  }, [location.pathname, hydrated, sessionChecked, authMode, logoutStatus]);
  const ingestionState = useTaxStore((state) => state.ingestionState);

  const [showStickyContinue, setShowStickyContinue] = useState(false);
  const mainContentRef = useRef<HTMLDivElement>(null);

  const handleMainScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (activeStep === 5) {
      setShowStickyContinue(e.currentTarget.scrollTop > 240);
    } else {
      setShowStickyContinue(false);
    }
  };

  // Guest Session countdown ticker
  useEffect(() => {
    if (authMode !== 'GUEST') return;
    const interval = setInterval(() => {
      setSessionTimeLeft((prev) => (prev > 0 ? prev - 1 : 900));
    }, 1000);
    return () => clearInterval(interval);
  }, [authMode]);
  const isFloatingAIChatOpen = useTaxStore((state) => state.isFloatingAIChatOpen);
  const setIsFloatingAIChatOpen = useTaxStore((state) => state.setIsFloatingAIChatOpen);

  // Workspace entrance card coordinate tracking
  const [authCardCoords, setAuthCardCoords] = useState({ x: 0, y: 0 });
  const [authCardHovered, setAuthCardHovered] = useState(false);
  const [authCardTilt, setAuthCardTilt] = useState({ x: 0, y: 0 });
  const [googleGsiState, setGoogleGsiState] = useState<'loading' | 'ready' | 'success' | 'failed'>('loading');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastType, setToastType] = useState<'error' | 'success' | 'info'>('info');

  const showToast = (message: string, type: 'error' | 'success' | 'info' = 'error') => {
    setToastMessage(message);
    setToastType(type);
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  const handleAuthCardMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setAuthCardCoords({ x, y });

    // Calculate tilt (max 1.5 degrees for premium depth)
    const tiltX = -((y / rect.height) - 0.5) * 1.5;
    const tiltY = ((x / rect.width) - 0.5) * 1.5;
    setAuthCardTilt({ x: tiltX, y: tiltY });
  };


  // Generate 40 twinkling particles for unified background canvas
  const particles = useMemo(() => {
    return Array.from({ length: 40 }).map((_, idx) => ({
      id: idx,
      x: Math.random() * 100,
      y: Math.random() * 100,
      size: Math.random() * 1.8 + 0.6, // 0.6px to 2.4px
      delay: Math.random() * 5,
      duration: Math.random() * 6 + 5, // 5s to 11s
    }));
  }, []);

  // Smooth High-Performance Mouse Parallax (Optimized to avoid global root style invalidations)
  useEffect(() => {
    // Parallax handled via GPU compositing layers without root CSS variable invalidation
  }, []);

  const theme = useSidebarStore((state) => state.theme);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('dark');

  // Sync theme with document.documentElement
  useEffect(() => {
    const root = document.documentElement;
    const updateTheme = () => {
      let activeTheme: 'light' | 'dark' = 'dark';
      if (theme === 'dark') {
        root.classList.add('dark');
        activeTheme = 'dark';
      } else if (theme === 'light') {
        root.classList.remove('dark');
        activeTheme = 'light';
      } else if (theme === 'system') {
        const systemTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        if (systemTheme === 'dark') {
          root.classList.add('dark');
          activeTheme = 'dark';
        } else {
          root.classList.remove('dark');
          activeTheme = 'light';
        }
      }
      setResolvedTheme(activeTheme);
    };

    updateTheme();

    if (theme === 'system') {
      const media = window.matchMedia('(prefers-color-scheme: dark)');
      const listener = () => updateTheme();
      media.addEventListener('change', listener);
      return () => media.removeEventListener('change', listener);
    }
  }, [theme]);

  // Stepped thinking timer in Stage 4
  useEffect(() => {
    if (activeStep === 4) {
      setAnalysisProgress(0);
      const t1 = setTimeout(() => setAnalysisProgress(1), 800);
      const t2 = setTimeout(() => setAnalysisProgress(2), 1600);
      const t3 = setTimeout(() => setAnalysisProgress(3), 2400);
      const t4 = setTimeout(() => setAnalysisProgress(4), 3200);
      return () => {
        clearTimeout(t1);
        clearTimeout(t2);
        clearTimeout(t3);
        clearTimeout(t4);
      };
    }
  }, [activeStep]);

  // Automatically clear overlay modals when routing step changes
  useEffect(() => {
    setShowConfirmScreen(false);
    setShowCelebration(false);
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
    setShowStickyContinue(false);
  }, [activeStep]);

  const runCloudSync = useCallback(async (account: UserProfile, choice?: 'local' | 'account') => {
    const run = ++syncRunRef.current;
    setAutosaveError(null);
    setIsConflictDialogOpen(false);
    const outcome = await syncAuthenticatedCloudWorkspace(account, TAX_CONFIG.assessmentYear, {
      getLocalState: useTaxStore.getState,
      hydrateCloudWorkspace,
      setUser,
      setAuthMode,
      setCloudSyncStatus: updateCloudSyncStatus,
      setCloudSyncError,
      onConflict: (cloud) => {
        setCloudConflict(cloud);
        setIsConflictDialogOpen(true);
      },
      isActive: () => run === syncRunRef.current,
    }, choice);
    if (outcome === 'saved') {
      showToast(`Your work from this session is now saved to ${account.email}.`, 'success');
    }
    return outcome;
  }, [hydrateCloudWorkspace, setUser, setAuthMode, updateCloudSyncStatus]);
  // The autosave controller is created once; it reaches the current runCloudSync through this ref.
  const runCloudSyncRef = useRef(runCloudSync);
  runCloudSyncRef.current = runCloudSync;

  const handleGoogleCredential = useCallback(async (credential: string) => {
    setIsAuthenticating(true);
    setGoogleGsiState('loading');
    // The session cookie may switch accounts below, so autosave must not run meanwhile.
    const wasReady = cloudSyncStatusRef.current === 'ready';
    if (wasReady) updateCloudSyncStatus('loading');
    try {
      const sessionState = await SessionService.authenticateWithGoogle(credential);
      if (!sessionState.user) {
        throw new Error('Verified Google user profile missing from server response.');
      }
      await runCloudSync(sessionState.user);
      setGoogleGsiState('success');

      const redirectPath = new URLSearchParams(window.location.search).get('redirect');
      const redirectStep = redirectPath ? stepForPath(redirectPath)?.activeStep ?? 11 : 11;
      navigateToStep(redirectStep);
    } catch (err: any) {
      console.error('[GIS] Server credential verification failed:', err?.message || err);
      if (wasReady) updateCloudSyncStatus('ready');
      setGoogleGsiState('ready');
      const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || import.meta.env.GOOGLE_CLIENT_ID;
      if (clientId) {
        GoogleAuthService.refreshChallenge(clientId).catch(() => {});
      }
      showToast(err?.message || 'Unable to verify Google Sign-In. Please try again.', 'error');
    } finally {
      setIsAuthenticating(false);
    }
  }, [navigateToStep, runCloudSync, updateCloudSyncStatus]);

  const retryCloudWorkspaceSync = useCallback(async () => {
    if (!user) return;
    const outcome = await runCloudSync(user);
    if (outcome === 'loaded') {
      showToast('Cloud tax workspace restored.', 'success');
    } else if (outcome === 'error') {
      showToast('Still not synced. Auto-save stays paused.', 'error');
    }
  }, [user, runCloudSync]);

  // Never rejects: a failure shows through logoutStatus. Resolves to whether the server confirmed.
  const signOut = useCallback(async () => {
    setIsSigningOut(true);
    try {
      await SessionService.logoutSession();
      return true;
    } catch (err: any) {
      console.warn('Sign-out not confirmed by the server:', err?.message || err);
      return false;
    } finally {
      setIsSigningOut(false);
    }
  }, []);

  // The one place that reacts to a sign-out, whichever tab, timer or button started it.
  const prevLogoutStatusRef = useRef(logoutStatus);
  useEffect(() => {
    const wasUnresolved = prevLogoutStatusRef.current !== 'idle';
    prevLogoutStatusRef.current = logoutStatus;
    if (logoutStatus === 'idle') {
      if (!wasUnresolved) return;
      GoogleAuthService.revokeSession();
      purgeSession();
      setGoogleGsiState('ready');
      const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || import.meta.env.GOOGLE_CLIENT_ID;
      if (clientId) {
        GoogleAuthService.refreshChallenge(clientId).catch(() => {});
      }
      navigateToStep(2);
      return;
    }
    autosaveControllerRef.current?.cancel();
    syncRunRef.current++;
    setAutosaveError(null);
    setIsConflictDialogOpen(false);
    updateCloudSyncStatus('idle');
    setCloudSyncError(null);
    if (logoutStatus === 'failed') {
      purgeSession();
      return;
    }
    // The tab that started this may have been closed: never stay pending without a retry button.
    const timer = setTimeout(() => {
      if (getLogoutStatus() === 'pending') setLogoutStatus('failed');
    }, LOGOUT_TIMEOUT_MS + 1000);
    return () => clearTimeout(timer);
  }, [logoutStatus, purgeSession, navigateToStep, updateCloudSyncStatus]);

  // Verify server-side session cookie on app bootstrap (authoritative identity source)
  useEffect(() => {
    let active = true;
    const run = syncRunRef.current;
    // A sign-in, sign-out or guest start that happened meanwhile wins over this check.
    const superseded = () => !active || run !== syncRunRef.current;
    if (isLogoutUnresolved()) {
      // A sign-out the server never confirmed: finish it, do not restore the account.
      setLogoutStatus('failed');
      setSessionChecked(true);
      signOut();
      return;
    }
    SessionService.fetchSession()
      .then(async (sessionState) => {
        if (superseded()) return;
        if (sessionState.authenticated && sessionState.authMode === 'GOOGLE' && sessionState.user) {
          await runCloudSync(sessionState.user);
        } else if (sessionState.authMode === 'GUEST') {
          updateCloudSyncStatus('idle');
          setCloudSyncError(null);
          setAuthMode('GUEST');
        } else {
          updateCloudSyncStatus('idle');
          setCloudSyncError(null);
          if (hasWork(workspaceSnapshot(useTaxStore.getState()))) {
            // The session ended with work unsaved: keep it as guest work. Inactivity expiry still applies.
            await SessionService.startGuestSession().catch(() => {});
            if (!superseded()) setAuthMode('GUEST');
          } else {
            clearSession();
          }
        }
      })
      .catch(() => {
        if (superseded()) return;
        updateCloudSyncStatus('idle');
        setCloudSyncError(null);
        // Server unreachable: that must not delete unsaved work.
        if (hasWork(workspaceSnapshot(useTaxStore.getState()))) setAuthMode('GUEST');
        else clearSession();
      })
      .finally(() => {
        if (active) setSessionChecked(true);
      });

    return () => {
      active = false;
      syncRunRef.current++;
    };
  }, []);

  const autosaveControllerRef = useRef<ReturnType<typeof createDebouncedCloudAutosaveController> | null>(null);
  if (!autosaveControllerRef.current) {
    autosaveControllerRef.current = createDebouncedCloudAutosaveController({
      delayMs: 1000,
      assessmentYear: TAX_CONFIG.assessmentYear,
      getAuthMode: () => useTaxStore.getState().authMode,
      getCloudSyncStatus: () => cloudSyncStatusRef.current,
      getPayload: () => workspaceSnapshot(useTaxStore.getState()),
      onSaveError: (msg) => {
        console.warn('Cloud workspace auto-save deferred:', msg);
        setAutosaveError(msg);
      },
      onSaveSuccess: () => setAutosaveError(null),
      // Another tab or device saved first: reload and, if both sides have work, ask which to keep.
      onConflict: () => {
        const account = useTaxStore.getState().user;
        if (account) void runCloudSyncRef.current(account);
      },
    });
  }

  useEffect(() => {
    return () => {
      // Not dispose(): StrictMode re-runs effects on the same ref, which would kill autosave for good.
      autosaveControllerRef.current?.cancel();
    };
  }, []);

  // Debounced cloud sync ONLY when authenticated Google session has successfully hydrated
  useEffect(() => {
    if (authMode !== 'GOOGLE' || cloudSyncStatus !== 'ready') {
      autosaveControllerRef.current?.cancel();
      return;
    }
    autosaveControllerRef.current?.schedule();
  }, [
    authMode,
    cloudSyncStatus,
    incomeProfile,
    confirmedDeductions,
    chatHistory,
    formType,
    multiHouse,
    foreignAssets,
    filingHistory,
    uploadedFiles,
    taxProfiles,
    activeProfileId,
  ]);

  const handleDeleteSavedData = async () => {
    if (isDeletingSavedData) return;
    setIsDeletingSavedData(true);
    try {
      await deleteSavedWorkspace({
        pauseAutosave: () => {
          updateCloudSyncStatus('loading');
          autosaveControllerRef.current?.cancel();
        },
        resumeAutosave: () => updateCloudSyncStatus('ready'),
        waitForAutosave: () => autosaveControllerRef.current?.idle() ?? Promise.resolve(),
        deleteRemote: () => SessionService.deleteCloudWorkspace(TAX_CONFIG.assessmentYear),
        signOut,
      });
      setIsDeleteConfirmOpen(false);
      setIsSettingsOpen(false);
      showToast('Your saved tax data was deleted from our servers.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Could not delete your saved data. Nothing was changed.', 'error');
    } finally {
      setIsDeletingSavedData(false);
    }
  };

  // Google GIS script loader and ID client initialization on mount
  useEffect(() => {
    let active = true;

    if (googleGsiState === 'ready' || googleGsiState === 'success') {
      return;
    }

    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || import.meta.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      setGoogleGsiState('failed');
      return;
    }

    GoogleAuthService.initializeIdClient(
      clientId,
      (credential) => {
        handleGoogleCredential(credential);
      },
      (err) => {
        if (!active) return;
        console.error('[GIS] Identity credential error:', err?.message || err);
        setGoogleGsiState('ready');
      }
    )
      .then(() => {
        if (!active) return;
        setGoogleGsiState('ready');
      })
      .catch((err) => {
        if (!active) return;
        console.error('[GIS] Failed to preload Google Identity SDK:', err);
        setGoogleGsiState('failed');
      });

    return () => {
      active = false;
    };
  }, [handleGoogleCredential]);

  const signInExpired = [cloudSyncError, autosaveError].some((msg) => msg?.includes(SESSION_EXPIRED_MESSAGE));

  // Trigger GIS prompt from secondary Sign-In surfaces (Sidebar / mobile header)
  const handleGoogleSignIn = async () => {
    if (googleGsiState === 'loading' || (googleGsiState === 'success' && authMode === 'GOOGLE' && !signInExpired)) {
      return;
    }

    const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID || import.meta.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      showToast("Google OAuth is not configured yet. Set VITE_GOOGLE_CLIENT_ID in environment variables.", 'error');
      return;
    }

    try {
      if (googleGsiState === 'success') {
        // The earlier sign-in used up its single-use nonce.
        await GoogleAuthService.refreshChallenge(clientId);
        setGoogleGsiState('ready');
      }
      await GoogleAuthService.promptSignIn(clientId);
    } catch (err: any) {
      if (err?.message === 'USE_SIGNIN_SCREEN') {
        const currentPath = window.location.pathname;
        if (currentPath !== '/start') {
          navigate(`/start?redirect=${encodeURIComponent(currentPath)}`);
        }
        showToast("Click 'Continue with Google' on the sign-in card to authenticate.", 'info');
        return;
      }
      setGoogleGsiState('ready');
      showToast("Unable to launch Google Sign-In prompt. Try the sign-in card.", 'error');
    }
  };

  useEffect(() => {
    if (
      hydrated &&
      sessionChecked &&
      location.pathname === '/start' &&
      authMode !== null &&
      !new URLSearchParams(location.search).get('redirect')
    ) {
      navigate(pathForStep(11), { replace: true });
    }
  }, [hydrated, sessionChecked, location.pathname, location.search, authMode, navigate]);

  // Guest Session Inactivity Expiry (15 minutes, guest mode only)
  useEffect(() => {
    if (authMode === 'GUEST') {
      const maxInactiveMs = 15 * 60 * 1000;

      const checkExpiry = () => {
        if (useTaxStore.getState().user) return; // signed in, with work waiting to be saved
        try {
          const lastActiveStr = sessionStorage.getItem('taxsense_last_active') || localStorage.getItem('taxsense_last_active');
          if (lastActiveStr) {
            const inactiveMs = Date.now() - parseInt(lastActiveStr, 10);
            if (inactiveMs > maxInactiveMs) {
              signOut().then((confirmed) => {
                if (confirmed) alert("Your guest tax session has expired after 15 minutes of inactivity for privacy and security.");
              });
              purgeSession();
              sessionStorage.removeItem('taxsense_last_active');
              localStorage.removeItem('taxsense_last_active');
              navigateToStep(2);
            }
          }
        } catch {}
      };

      checkExpiry();

      const now = Date.now();
      try {
        sessionStorage.setItem('taxsense_last_active', now.toString());
        localStorage.removeItem('taxsense_last_active');
      } catch {}

      const interval = setInterval(checkExpiry, 30000);

      let lastWrite = now;
      const refreshActivity = () => {
        const current = Date.now();
        if (current - lastWrite > 5000) {
          try {
            sessionStorage.setItem('taxsense_last_active', current.toString());
          } catch {}
          lastWrite = current;
        }
      };

      window.addEventListener('mousemove', refreshActivity);
      window.addEventListener('keydown', refreshActivity);
      window.addEventListener('click', refreshActivity);

      return () => {
        clearInterval(interval);
        window.removeEventListener('mousemove', refreshActivity);
        window.removeEventListener('keydown', refreshActivity);
        window.removeEventListener('click', refreshActivity);
      };
    }
  }, [authMode]);

  // Global keyboard shortcut listeners
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Toggle sidebar: Cmd/Ctrl + B
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        useSidebarStore.getState().toggleCollapsed();
      }

      // Stage jumps: only when activeStep >= 3 and not typing in input
      if (activeStep >= 3 && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
        switch (e.key) {
          case '1':
            navigateToStep(11); // Dashboard Hub
            break;
          case '2':
            navigateToStep(3);  // Documents
            break;
          case '3':
            navigateToStep(4);  // AI Analysis
            break;
          case '4':
            navigateToStep(5);  // Recommendations
            break;
          case '5':
            navigateToStep(6);  // Tax Return
            break;
          case '6':
            navigateToStep(10); // History logs
            break;
          case '7':
            setIsSettingsOpen(prev => !prev); // Toggle Settings
            break;
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeStep]);

  // Derive taxData state from Zustand store for calculations and reviews
  const taxData: TaxData = useMemo(
    () => buildTaxData(incomeProfile, confirmedDeductions),
    [incomeProfile, confirmedDeductions]
  );

  // Memoize tax calculation result to avoid redundant evaluations
  const taxCalculationResult = useMemo(() => {
    return calculateTax(taxData);
  }, [taxData]);
  const acceptExtractedData = (_confirmedData: TaxData) => {
    setShowConfirmScreen(false);
    navigateToStep(4); // Route to Copilot diagnosis stage
  };

  const handleNumericChange = (field: 'grossSalary' | 'otherIncome' | 'tdsDeducted', val: string) => {
    const numeric = parseFloat(val.replace(/[^0-9.]/g, '')) || 0;
    setIncomeProfile({ [field]: numeric });
  };

  const executeFilingSubmission = () => {
    // Collect active values and push into log history
    const taxSummary = taxCalculationResult;
    const optimalTax = taxSummary.recommendedRegime === 'NEW'
      ? taxSummary.newRegime.totalTaxPayable
      : taxSummary.oldRegime.totalTaxPayable;
    const netTax = Math.max(0, optimalTax - taxData.tdsDeducted);
    const randomId = `TXS-${Math.floor(100000 + Math.random() * 900000)}`;
    const curDate = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

    const saved = addFilingHistory({
      id: randomId,
      date: curDate,
      grossSalary: taxData.grossSalary,
      totalDeductions: taxData.deduction80C + taxData.deduction80D + taxData.hraExemption + taxData.section24b,
      netTaxPaid: netTax,
      recommendedRegime: taxSummary.recommendedRegime,
      formType: formType,
      taxData: { ...taxData }
    });

    if (!saved) {
      showToast(
        'You already have 50 saved returns, the most TaxSense keeps. Clear the archive history in Settings before saving another.',
        'error'
      );
      return;
    }

    setShowCelebration(true);
  };

  // handleDownloadHistoryJSON/PDF used to live here, calling ExportService,
  // but were never passed to <HistoryArchive> or called anywhere -- that
  // component reads filingHistory from the store directly and had its own
  // separate (alert()-only, non-functional) download handler instead. Real
  // downloads now live directly in HistoryArchive.tsx, next to the data they
  // export.

  // Get dynamic greeting greeting message based on time of day
  const getGreeting = () => {
    const hours = new Date().getHours();
    const shortName = (incomeProfile?.employeeName || '').trim().split(/\s+/)[0];
    const suffix = shortName ? `, ${shortName}` : '';
    if (hours < 12) return `Good Morning${suffix}`;
    if (hours < 18) return `Good Afternoon${suffix}`;
    return `Good Evening${suffix}`;
  };

  // Replaces the whole app, so nothing behind it can be read or used.
  if (logoutStatus === 'failed') {
    return <SignOutPendingDialog isRetrying={isSigningOut} onRetry={signOut} />;
  }

  // Prevent any unhydrated flash or flicker by deferring until state is resolved
  if (!hydrated) {
    return (
      <div className="min-h-screen bg-[#020202] flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-center">
            <Calculator className="h-5 w-5 text-emerald-400 animate-pulse" />
          </div>
          <span className="text-[9px] text-slate-500 font-extrabold uppercase tracking-widest">Loading your workspace...</span>
        </div>
      </div>
    );
  }

  if (currentStep === 'HOME') {
    return <LandingPage onStart={() => { navigateToStep(2); }} />;
  }

  if (isNotFound) {
    return <NotFoundPage onHome={() => navigate(HOME_PATH)} onDashboard={() => navigate(pathForStep(11))} />;
  }

  return (
    <div id="taxsense-app" className="min-h-screen bg-gradient-to-b from-sky-100 via-slate-50 to-emerald-50 text-slate-900 dark:bg-[#020202] dark:from-transparent dark:via-transparent dark:to-transparent dark:text-slate-100 flex font-sans select-none antialiased relative overflow-hidden" style={{ WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' }}>

      {/* Layer 5: Pinned fixed cinematic noise texture across the viewport (GPU-accelerated) */}
      <div
        className="cinematic-noise"
        style={{ transform: 'translate3d(0, 0, 0)', opacity: resolvedTheme === 'light' ? 0.015 : 0.025 }}
      />

      {/* BACKGROUND FLOATING EFFECTS: Ambient Glows */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1.5, ease: 'easeOut' }}
        style={{
          transform: 'translate3d(0, 0, 0)',
        }}
        className="absolute inset-0 z-0 overflow-hidden pointer-events-none"
      >
        {/* Top Left: Large dark emerald ambient light */}
        <div
          style={{
            background: resolvedTheme === 'light'
              ? 'radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.04) 0%, transparent 70%)'
              : 'radial-gradient(circle at 20% 20%, rgba(16, 185, 129, 0.075) 0%, transparent 70%)',
            filter: 'blur(120px)'
          }}
          className="absolute -top-[20%] -left-[20%] w-[1000px] h-[1000px] pointer-events-none animate-ambient-drift-tl"
        />

        {/* Bottom Right: Soft cyan/blue ambient light */}
        <div
          style={{
            background: resolvedTheme === 'light'
              ? 'radial-gradient(circle at 80% 80%, rgba(59, 130, 246, 0.02) 0%, transparent 70%)'
              : 'radial-gradient(circle at 80% 80%, rgba(59, 130, 246, 0.04) 0%, transparent 70%)',
            filter: 'blur(140px)'
          }}
          className="absolute -bottom-[20%] -right-[20%] w-[1000px] h-[1000px] pointer-events-none animate-ambient-drift-br"
        />
      </motion.div>

      {/* Layer 4: Screen Edges Soft Vignette */}
      <div className="absolute inset-0 z-0 pointer-events-none shadow-[inset_0_0_150px_rgba(255,255,255,0.4)] dark:shadow-[inset_0_0_150px_rgba(0,0,0,0.55)]" />

      {/* Layer 6: Soft background grid texture faded toward edges */}
      <div
        style={{
          backgroundImage: resolvedTheme === 'light'
            ? 'linear-gradient(rgba(15,23,42,0.025) 1px, transparent 1px), linear-gradient(90deg, rgba(15,23,42,0.025) 1px, transparent 1px)'
            : 'linear-gradient(rgba(255,255,255,0.004) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.004) 1px, transparent 1px)',
          backgroundSize: '100px 100px',
          WebkitMaskImage: 'radial-gradient(circle at 50% 50%, black 30%, transparent 80%)',
          maskImage: 'radial-gradient(circle at 50% 50%, black 30%, transparent 80%)'
        }}
        className="absolute inset-0 z-0 pointer-events-none"
      />

      {/* TWINKLING PARTICLE FIELD */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1.8, delay: 0.2 }}
        style={{
          transform: 'translate3d(0, 0, 0)',
        }}
        className="absolute inset-0 pointer-events-none overflow-hidden z-1"
      >
        {particles.map((p) => (
          <div
            key={p.id}
            style={{
              left: `${p.x}%`,
              top: `${p.y}%`,
              width: `${p.size}px`,
              height: `${p.size}px`,
              animationDelay: `${p.delay}s`,
              animationDuration: `${p.duration}s`,
            }}
            className="absolute bg-emerald-400/20 rounded-full animate-particle-twinkle"
          />
        ))}
      </motion.div>

      <Suspense fallback={
        <div className="relative z-10 flex-1 min-h-screen bg-[#040608]/40 p-8 space-y-6 animate-pulse font-sans">
          <div className="flex gap-4 items-center">
            <div className="w-12 h-12 bg-slate-200/10 dark:bg-slate-800/20 rounded-xl" />
            <div className="space-y-2">
              <div className="w-32 h-4 bg-slate-200/10 dark:bg-slate-800/20 rounded-lg" />
              <div className="w-48 h-3 bg-slate-200/10 dark:bg-slate-800/20 rounded-lg" />
            </div>
          </div>
          <div className="w-full h-64 bg-slate-200/10 dark:bg-slate-800/20 rounded-3xl" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="h-32 bg-slate-200/10 dark:bg-slate-800/20 rounded-2xl" />
            <div className="h-32 bg-slate-200/10 dark:bg-slate-800/20 rounded-2xl" />
            <div className="h-32 bg-slate-200/10 dark:bg-slate-800/20 rounded-2xl" />
          </div>
        </div>
      }>
        {/* Stage 2: Sandbox Entry (No Sidebar) */}
        <div style={{ display: activeStep === 2 ? 'block' : 'none' }} className="w-full">
          <WorkspaceSelection
            googleGsiState={googleGsiState}
            isAuthenticating={isAuthenticating}
            onLaunchSandbox={async () => {
              setIsAuthenticating(true);
              try {
                await SessionService.startGuestSession();
                syncRunRef.current++;
                startGuestWorkspace();
                const redirectPath = new URLSearchParams(window.location.search).get('redirect');
                const redirectStep = redirectPath ? stepForPath(redirectPath)?.activeStep ?? 11 : 11;
                navigateToStep(redirectStep);
              } catch (err: any) {
                showToast(err?.message || 'Unable to initialize secure guest session.', 'error');
              } finally {
                setIsAuthenticating(false);
              }
            }}
            onGoogleSignIn={handleGoogleSignIn}
            onBackToHome={() => { setStep('HOME'); navigate(HOME_PATH); }}
          />
        </div>

        {hydrated && activeStep >= 3 && (() => {
          return (
            <div className="relative z-10 flex-1 flex flex-col md:flex-row h-screen overflow-hidden bg-transparent">
              <Sidebar
                activeStep={activeStep}
                setActiveStep={navigateToStep}
                taxCalculationResult={taxCalculationResult}
                taxData={taxData}
                ingestionState={ingestionState}
                backgroundStatusMessage={backgroundStatusMessage}
                backgroundProgress={backgroundProgress}
                authMode={authMode}
                sessionTimeLeft={sessionTimeLeft}
                user={user}
                incomeProfile={incomeProfile}
                isSettingsOpen={isSettingsOpen}
                setIsSettingsOpen={setIsSettingsOpen}
                onOpenWhatIf={() => setIsWhatIfOpen(true)}
                onOpenFilingGuide={() => setIsFilingGuideOpen(true)}
                onGoogleSignIn={handleGoogleSignIn}
                onLogout={signOut}
              />

              {/* Viewport Core Workspace Area */}
              <div className="flex-1 flex flex-col h-full overflow-hidden">

                {/* Mobile Pinned Header Bar (Outside mainContentRef so it never scrolls away) */}
                <header className="md:hidden flex items-center justify-between px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.06] bg-white/90 dark:bg-[#080d17]/90 backdrop-blur-xl z-30 shrink-0 select-none">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      aria-label="Open navigation menu"
                      onClick={() => useSidebarStore.getState().toggleMobileOpen()}
                      className="p-2 -ml-1 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-white/[0.04] active:bg-slate-200 dark:active:bg-white/[0.08] border border-slate-200 dark:border-white/[0.06] rounded-xl transition-colors cursor-pointer"
                    >
                      <Menu className="w-5 h-5" />
                    </button>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-sm tracking-tight text-slate-900 dark:text-white">TaxSense</span>
                      <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-md border border-blue-500/20">AY 2025-26</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {authMode === 'GUEST' ? (
                      <button
                        onClick={handleGoogleSignIn}
                        className="px-2.5 py-1 text-[10px] font-bold bg-blue-600 hover:bg-blue-500 text-white rounded-lg uppercase tracking-wider shadow-xs cursor-pointer transition-colors"
                      >
                        Sign In
                      </button>
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-white/[0.08] flex items-center justify-center">
                        <User className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                      </div>
                    )}
                  </div>
                </header>

                {/* Mobile Horizontal Tax Status Ribbon (Scrollable horizontally, pinned under mobile header) */}
                {activeStep >= 3 && activeStep <= 9 && (
                  <div className="md:hidden flex items-center gap-2 overflow-x-auto scrollbar-none px-3.5 py-2 bg-slate-50/90 dark:bg-[#060a12]/90 border-b border-slate-200/60 dark:border-white/[0.04] shrink-0 z-20 select-none text-[10px]">
                    <span className="font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider text-[8px] shrink-0 mr-0.5">Status:</span>

                    {/* Salary */}
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 rounded-md font-medium border border-slate-200 dark:border-white/[0.04] shrink-0">
                      <span className="opacity-70 text-[8px] uppercase tracking-wider font-bold">Salary</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{formatINR(taxData.grossSalary)}</span>
                    </div>

                    {/* ITR */}
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 rounded-md font-medium border border-slate-200 dark:border-white/[0.04] shrink-0">
                      <span className="opacity-70 text-[8px] uppercase tracking-wider font-bold">ITR</span>
                      <span className="font-bold text-slate-900 dark:text-slate-100">{formType}</span>
                    </div>

                    {/* Claimed */}
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 rounded-md font-medium border border-slate-200 dark:border-white/[0.04] shrink-0">
                      <span className="opacity-70 text-[8px] uppercase tracking-wider font-bold">Claimed</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        {formatINR(
                          taxData.deduction80C +
                          taxData.deduction80D +
                          taxData.hraExemption +
                          taxData.section24b
                        )}
                      </span>
                    </div>

                    {/* Savings */}
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 rounded-md font-bold shrink-0">
                      <span className="opacity-75 text-[8px] uppercase tracking-wider font-bold">Savings</span>
                      <span className="font-mono font-black">{formatINR(taxCalculationResult.savings)}</span>
                    </div>

                    {/* Regime */}
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 rounded-md font-bold shrink-0">
                      <span className="opacity-75 text-[8px] uppercase tracking-wider font-bold">Regime</span>
                      <span className="font-bold">{taxCalculationResult.recommendedRegime === 'NEW' ? 'New' : 'Old'}</span>
                    </div>
                  </div>
                )}

                {/* Persistent Desktop Tax Summary HUD */}
                {activeStep >= 3 && activeStep <= 9 && (
                  <div className="hidden md:flex w-full h-[60px] bg-white/80 dark:bg-slate-950/40 border-b border-slate-200/80 dark:border-white/[0.03] backdrop-blur-xl px-6 transition-colors duration-200 shadow-xs shrink-0 z-20 relative items-center">
                    <div className="w-full max-w-7xl mx-auto flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[9px] mr-1">Tax Status:</span>

                        {/* Salary */}
                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 rounded-lg font-medium border border-slate-200 dark:border-white/[0.02]">
                          <span className="opacity-70 text-[9px] uppercase tracking-wider font-bold">Salary</span>
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-200">{formatINR(taxData.grossSalary)}</span>
                        </div>

                        {/* ITR */}
                        <div className={`flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 rounded-lg font-medium border border-slate-200 dark:border-white/[0.02] ${showStickyContinue && activeStep === 5 ? 'hidden md:flex' : 'flex'}`}>
                          <span className="opacity-70 text-[9px] uppercase tracking-wider font-bold">ITR</span>
                          <span className="font-bold text-slate-900 dark:text-slate-200">{formType}</span>
                        </div>

                        {/* Claimed */}
                        <div className={`flex items-center gap-1.5 px-2.5 py-1 bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 rounded-lg font-medium border border-slate-200 dark:border-white/[0.02] ${showStickyContinue && activeStep === 5 ? 'hidden md:flex' : 'flex'}`}>
                          <span className="opacity-70 text-[9px] uppercase tracking-wider font-bold">Claimed</span>
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-200">
                            {formatINR(
                              taxData.deduction80C +
                              taxData.deduction80D +
                              taxData.hraExemption +
                              taxData.section24b
                            )}
                          </span>
                        </div>

                        {/* Savings */}
                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 rounded-lg font-bold">
                          <span className="opacity-75 text-[9px] uppercase tracking-wider font-bold">Savings</span>
                          <span className="font-mono font-black">{formatINR(taxCalculationResult.savings)}</span>
                        </div>

                        {/* Regime */}
                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 rounded-lg font-bold">
                          <span className="opacity-75 text-[9px] uppercase tracking-wider font-bold">Regime</span>
                          <span className="font-bold">{taxCalculationResult.recommendedRegime === 'NEW' ? 'New Regime' : 'Old Regime'}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        {showStickyContinue && activeStep === 5 && (
                          <button
                            onClick={() => navigateToStep(6)}
                            className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-[10px] uppercase tracking-wider rounded-lg transition-all cursor-pointer shadow-md flex items-center gap-1.5 active:scale-95 duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400"
                          >
                            <span>Continue</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Main Content Viewport */}
                <div
                  ref={mainContentRef}
                  onScroll={handleMainScroll}
                  className="flex-1 overflow-y-auto flex flex-col justify-between relative bg-transparent z-10"
                >
                  <main className={`flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 md:p-8 pb-28 md:pb-28 space-y-8 ${isPrivacyBlurred ? 'privacy-blur-active' : ''}`}>

                    {(cloudSyncStatus === 'error' || cloudSyncStatus === 'loading' || cloudSyncStatus === 'conflict' || autosaveError) && (
                      <div
                        role="alert"
                        className="rounded-2xl border border-amber-500/30 bg-amber-500/10 backdrop-blur-md px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-slate-900 dark:text-slate-100"
                      >
                        <div className="flex items-start gap-3">
                          <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                          <div className="space-y-0.5 text-sm">
                            <p className="font-semibold">
                              {cloudSyncStatus === 'loading'
                                ? 'Syncing with your account...'
                                : cloudSyncStatus === 'conflict'
                                  ? "This session's work is not saved"
                                  : cloudSyncStatus === 'error'
                                    ? 'Not synced with your account'
                                    : 'Your latest changes are not saved'}
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {cloudSyncStatus === 'loading'
                                ? 'Auto-save starts once this finishes.'
                                : cloudSyncStatus === 'conflict'
                                  ? 'Your account already has different tax data. Choose which to keep.'
                                  : cloudSyncError || autosaveError}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={cloudSyncStatus === 'loading'}
                          onClick={() => {
                            if (cloudSyncStatus === 'conflict') setIsConflictDialogOpen(true);
                            else if (signInExpired) handleGoogleSignIn();
                            else if (cloudSyncStatus === 'error') retryCloudWorkspaceSync();
                            else autosaveControllerRef.current?.schedule();
                          }}
                          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-100 text-xs font-semibold border border-slate-700/80 transition-colors cursor-pointer shrink-0"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncStatus === 'loading' ? 'animate-spin' : ''}`} />
                          <span>
                            {cloudSyncStatus === 'loading'
                              ? 'Syncing...'
                              : cloudSyncStatus === 'conflict'
                                ? 'Choose'
                                : signInExpired
                                  ? 'Sign in again'
                                  : 'Retry'}
                          </span>
                        </button>
                      </div>
                    )}

                    {isConflictDialogOpen && cloudConflict && user && (
                      <SignInConflictDialog
                        local={workspaceSnapshot(useTaxStore.getState())}
                        cloud={cloudConflict.workspace}
                        cloudUpdatedAt={cloudConflict.updatedAt}
                        accountEmail={user.email}
                        onUseLocal={() => runCloudSync(user, 'local')}
                        onUseAccount={() => runCloudSync(user, 'account')}
                        onClose={() => setIsConflictDialogOpen(false)}
                      />
                    )}

                    {/* Dialog Trigger: Extraction Confirmation */}
                    <AnimatePresence>
                      {showConfirmScreen && (
                        <motion.div
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.25 }}
                          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
                        >
                          <motion.div
                            initial={{ opacity: 0, scale: 0.95, y: 15 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95, y: 15 }}
                            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 max-w-lg w-full max-h-[90vh] overflow-y-auto shadow-2xl relative z-50 space-y-6"
                          >
                            <Suspense fallback={<div className="h-96 bg-slate-900/10 animate-pulse rounded-2xl" />}>
                              <ExtractionConfirm
                                extractedData={extractedData}
                                onConfirm={acceptExtractedData}
                                onCancel={() => {
                                  setShowConfirmScreen(false);
                                  setExtractedData(null);
                                }}
                                isProcessing={isExtracting}
                              />
                            </Suspense>
                          </motion.div>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <AnimatePresence mode="wait">
                      {/* Stage 11: Dashboard Command Center */}
                      {activeStep === 11 && (
                        <motion.div
                          key="step11-dashboard"
                          initial={{ opacity: 0, y: 15 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -15 }}
                          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                        >
                          <Suspense fallback={<div className="h-[600px] bg-slate-900/10 animate-pulse rounded-3xl" />}>
                            <DashboardCommandCenter
                              onNavigateStep={navigateToStep}
                              onOpenWhatIf={() => setIsWhatIfOpen(true)}
                              onOpenPdf={() => setIsPdfModalOpen(true)}
                              onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
                            />
                          </Suspense>
                        </motion.div>
                      )}

                      {/* Stage 3: Dedicated Document Vault page */}
                      {activeStep === 3 && (
                        <motion.div
                          key="step-3"
                          initial={{ opacity: 0, y: 15, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -15, scale: 0.98 }}
                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                          className="space-y-6"
                        >
                          <Suspense fallback={<div className="h-[400px] bg-slate-900/10 animate-pulse rounded-3xl" />}>
                            <DocumentVault
                              onFileUpload={() => { }}
                              setActiveStep={navigateToStep}
                              onViewExtractedFields={() => setShowConfirmScreen(true)}
                            />
                          </Suspense>

                          {/* Capital gains sub-panel -- decision 3 in
                              .ijfw/memory/plan.md: lives inside /vault
                              rather than as its own wizard step. */}
                          <div className="max-w-6xl mx-auto">
                            <Suspense fallback={<div className="h-64 bg-slate-900/10 animate-pulse rounded-3xl" />}>
                              <CapitalGainsUpload />
                            </Suspense>
                          </div>
                        </motion.div>
                      )}

                      {/* Stage 4: AI Analysis page */}
                      {activeStep === 4 && (
                        <motion.div
                          key="step-4"
                          initial={{ opacity: 0, y: 15, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -15, scale: 0.98 }}
                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                          className="font-sans max-w-6xl mx-auto space-y-6"
                        >
                          {uploadedFiles.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-20 px-4 text-center bg-white/75 dark:bg-slate-900/40 border-2 border-dashed border-slate-200/60 dark:border-slate-800/50 rounded-3xl backdrop-blur-md max-w-2xl mx-auto shadow-xs">
                              <div className="w-16 h-16 bg-slate-100/80 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-full flex items-center justify-center mb-4 shadow-sm">
                                <Sparkles className="w-8 h-8 text-slate-500 dark:text-slate-400 animate-pulse" />
                              </div>
                              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 tracking-tight">AI Audit Standby</h3>
                              <p className="text-xs text-slate-600 dark:text-slate-400 font-medium mt-2 max-w-sm mx-auto">
                                The TaxSense AI engine requires a Form 16 document to perform compliance validations. Upload a file in the Document Vault to begin the audit.
                              </p>
                            </div>
                          ) : (
                            <Suspense fallback={<div className="h-96 bg-slate-900/10 animate-pulse rounded-2xl" />}>
                              <AuditPanel
                                analysisProgress={analysisProgress}
                                taxData={taxData}
                                taxCalculationResult={taxCalculationResult}
                                formType={formType}
                                setActiveStep={navigateToStep}
                              />
                            </Suspense>
                          )}
                        </motion.div>
                      )}

                      {/* Stage 5: Recommendations page */}
                      {activeStep === 5 && (
                        <motion.div
                          key="step-5"
                          initial={{ opacity: 0, y: 15, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -15, scale: 0.98 }}
                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                          className="space-y-6 font-sans"
                        >
                          {taxData.grossSalary === 0 ? (
                            <div className="flex flex-col items-center justify-center py-20 px-4 text-center bg-white/75 dark:bg-slate-900/40 border-2 border-dashed border-slate-200/60 dark:border-slate-800/50 rounded-3xl backdrop-blur-md max-w-2xl mx-auto shadow-xs">
                              <div className="w-16 h-16 bg-slate-100/80 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-full flex items-center justify-center mb-4 shadow-sm">
                                <Cpu className="w-8 h-8 text-slate-500 dark:text-slate-400" />
                              </div>
                              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 tracking-tight">Diagnostic Standby</h3>
                              <p className="text-xs text-slate-600 dark:text-slate-400 font-medium mt-2 max-w-sm mx-auto">
                                Tax calculation diagnostics are waiting for income data. Upload a Form 16 or enter manual values to generate a regime comparison.
                              </p>
                            </div>
                          ) : (
                            <Suspense fallback={<div className="h-96 bg-slate-900/10 animate-pulse rounded-2xl" />}>
                              <RecommendationsPanel
                                taxData={taxData}
                                taxCalculationResult={taxCalculationResult}
                                incomeProfile={incomeProfile}
                                confirmedDeductions={confirmedDeductions}
                                formType={formType}
                                formatINR={formatINR}
                                setActiveStep={navigateToStep}
                              />
                            </Suspense>
                          )}
                        </motion.div>
                      )}

                      {/* Stage 6: Guided Filing Experience */}
                      {activeStep === 6 && (
                        <motion.div
                          key="step-6"
                          initial={{ opacity: 0, y: 15, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -15, scale: 0.98 }}
                          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                          className="space-y-6 font-sans"
                        >
                          <Suspense fallback={<div className="h-96 bg-slate-900/10 animate-pulse rounded-2xl" />}>
                            <FilingWorkspacePanel
                              guidedFilingStep={guidedFilingStep}
                              setGuidedFilingStep={setGuidedFilingStep}
                              incomeProfile={incomeProfile}
                              taxData={taxData}
                              handleNumericChange={handleNumericChange}
                              executeFilingSubmission={executeFilingSubmission}
                              taxCalculationResult={taxCalculationResult}
                              formatINR={formatINR}
                              setActiveStep={navigateToStep}
                            />
                          </Suspense>
                        </motion.div>
                      )}

                      {/* Stage 10: Timeline History & Archives */}
                      {activeStep === 10 && (
                        <Suspense fallback={<div className="h-96 bg-slate-900/10 animate-pulse rounded-2xl" />}>
                          <HistoryArchive
                            setActiveStep={navigateToStep}
                          />
                        </Suspense>
                      )}

                    </AnimatePresence>

                  </main>

                  {/* Unified Footer */}
                  <footer className="border-t border-slate-200/50 dark:border-white/[0.04] bg-white/30 dark:bg-[#040608]/30 backdrop-blur-md py-4 pb-20 sm:pb-4 px-8 mt-auto shrink-0 z-10 relative select-none">
                    <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-slate-500 dark:text-slate-450 font-sans">
                      <p className="font-mono uppercase tracking-wider text-[8.5px] font-bold text-center sm:text-left">
                        © 2026 TaxSense Inc. <span className="text-slate-300 dark:text-slate-700/60 mx-1.5">|</span> Built for Indian salaried employees under AY 2026-27 rules.
                      </p>
                      <div className="flex items-center gap-3 text-[8.5px] uppercase tracking-widest font-extrabold select-none">
                        <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-500 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full">
                          <span className="relative flex h-1.5 w-1.5">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
                          </span>
                          Session storage
                        </span>
                        <span className="text-slate-350 dark:text-slate-650">•</span>
                        <span className="text-blue-600 dark:text-blue-400">Gateway: Active</span>
                      </div>
                    </div>
                  </footer>

                </div>

              </div>

              <AICopilot isOpen={isFloatingAIChatOpen} onClose={() => setIsFloatingAIChatOpen(false)} />

              {/* Unified Floating AI Copilot Trigger */}
              <AnimatePresence>
                {!isFloatingAIChatOpen && activeStep !== 5 && (
                  <motion.button
                    initial={{ opacity: 0, scale: 0.8, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.8, y: 10 }}
                    transition={{ duration: 0.2 }}
                    onClick={() => {
                      if (activeStep === 10) {
                        setIsPdfModalOpen(true);
                      } else {
                        setIsFloatingAIChatOpen(true);
                      }
                    }}
                    title="Open TaxSense AI Copilot"
                    className="fixed right-4 bottom-4 sm:right-6 sm:bottom-6 z-40 px-4 py-2.5 bg-gradient-to-r from-purple-600 via-violet-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-xs rounded-full shadow-[0_4px_20px_rgba(139,92,246,0.4)] dark:shadow-[0_6px_25px_rgba(139,92,246,0.6)] cursor-pointer transition-all hover:scale-105 active:scale-95 flex items-center gap-2 group focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-purple-500 border border-purple-400/30 ring-2 ring-purple-500/20 font-sans"
                  >
                    <Sparkles className="w-4 h-4 text-purple-200 animate-pulse shrink-0 group-hover:rotate-12 transition-transform duration-300" />
                    <span className="hidden sm:inline">
                      {activeStep === 11 ? 'Need help claiming 80D?' :
                       activeStep === 6 ? 'Explain my tax computation?' :
                       activeStep === 10 ? 'Ready to submit your return?' :
                       'Ask AI Copilot'}
                    </span>
                    <span className="inline sm:hidden">AI Copilot</span>
                  </motion.button>
                )}
              </AnimatePresence>

              {/* Settings Dialog Panel Overlay */}
              <AnimatePresence>
                {isSettingsOpen && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.25 }}
                    className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm"
                  >
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95, y: 15 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.95, y: 15 }}
                      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 max-w-lg w-full shadow-2xl relative z-50 space-y-5 text-xs font-sans text-left text-slate-700 dark:text-slate-300"
                    >
                      <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <Settings className="w-4.5 h-4.5 text-slate-500 dark:text-slate-400" />
                          <span className="font-extrabold text-slate-800 dark:text-slate-200 uppercase tracking-wider text-[11px]">Filing Preferences & Sandbox Settings</span>
                        </div>
                        <button
                          onClick={() => setIsSettingsOpen(false)}
                          className="p-1 hover:bg-slate-100 dark:hover:bg-white/[0.04] rounded text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1 scrollbar-thin">
                        {/* Preset Profiles Section */}
                        <div className="space-y-1.5">
                          <span className="font-bold text-slate-900 dark:text-slate-200 block">Load Mock Filing Presets</span>
                          <div className="grid grid-cols-3 gap-2.5 pt-1">
                            {[
                              { id: 'developer', name: 'Salaried Developer', desc: '₹14.5L Salary + 80C' },
                              { id: 'freelancer', name: 'IT Freelancer', desc: '₹7.5L Gross, no HRA' },
                              { id: 'executive', name: 'Corporate Exec', desc: '₹45L HNW + Gains' }
                            ].map((preset) => (
                              <button
                                key={preset.id}
                                onClick={() => handleLoadPreset(preset.id as any)}
                                className="p-2.5 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950/40 dark:hover:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-xl cursor-pointer text-left transition-all duration-150 active:scale-95 flex flex-col justify-between h-20 w-full"
                              >
                                <span className="font-bold text-[10px] text-slate-850 dark:text-slate-250 leading-tight">{preset.name}</span>
                                <span className="text-[8.5px] text-slate-500 dark:text-slate-500 mt-1 leading-snug">{preset.desc}</span>
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Slab compliance selection */}
                        <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                          <div className="space-y-1.5">
                            <span className="font-bold text-slate-900 dark:text-slate-200 block">Assessment Compliance Year</span>
                            <select
                              value={complianceYear}
                              onChange={(e) => {
                                setComplianceYear(e.target.value);
                                localStorage.setItem('taxsense_compliance_year', e.target.value);
                                showToast(`Switched compliance rules to ${e.target.value}`, 'info');
                              }}
                              className="w-full bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 rounded-xl p-2.5 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer font-medium"
                            >
                              <option value="AY 2026-27 (New regime focus)">AY 2026-27 (New slab rules)</option>
                              <option value="AY 2025-26 (Standard slabs)">AY 2025-26 (Standard old slabs)</option>
                            </select>
                          </div>

                          <div className="space-y-1.5">
                            <span className="font-bold text-slate-900 dark:text-slate-200 block">ITR Filing Rules</span>
                            <div className="grid grid-cols-2 gap-2">
                              <label className="flex items-center gap-2 p-2 bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 rounded-xl cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={formType === 'ITR-2'}
                                  onChange={(e) => setFormType(e.target.checked ? 'ITR-2' : 'ITR-1')}
                                  className="rounded border-slate-300 dark:border-slate-800 text-blue-600 focus:ring-0 cursor-pointer"
                                />
                                <span className="font-semibold text-slate-600 dark:text-slate-400 text-[10px]">ITR-2 Form</span>
                              </label>
                              <label className="flex items-center gap-2 p-2 bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 rounded-xl cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={multiHouse}
                                  onChange={(e) => setMultiHouse(e.target.checked)}
                                  className="rounded border-slate-300 dark:border-slate-800 text-blue-600 focus:ring-0 cursor-pointer"
                                />
                                <span className="font-semibold text-slate-600 dark:text-slate-400 text-[10px]">Multi House</span>
                              </label>
                            </div>
                          </div>
                        </div>

                        {/* AI Engine & Temperature */}
                        <div className="grid grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800/80">
                          <div className="space-y-1.5">
                            <span className="font-bold text-slate-900 dark:text-slate-200 block">AI Copilot Brain</span>
                            <select
                              value={aiModel}
                              onChange={(e) => {
                                setAiModel(e.target.value);
                                localStorage.setItem('taxsense_ai_model', e.target.value);
                                showToast(`AI Copilot engine upgraded to ${e.target.value}`, 'success');
                              }}
                              className="w-full bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 rounded-xl p-2.5 focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer font-medium"
                            >
                              <option value="Gemini 1.5 Pro">Gemini 1.5 Pro (Default)</option>
                              <option value="Gemini 1.5 Flash">Gemini 1.5 Flash (Ultra Fast)</option>
                              <option value="Gemini 2.0 Flash (Experimental)">Gemini 2.0 Flash (Advanced)</option>
                            </select>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex justify-between items-center">
                              <span className="font-bold text-slate-900 dark:text-slate-200">AI Temperature</span>
                              <span className="font-mono text-[10px] text-blue-600 dark:text-blue-400 font-bold">{aiTemperature}</span>
                            </div>
                            <div className="flex items-center gap-2 pt-2">
                              <input
                                type="range"
                                min="0.1"
                                max="1.0"
                                step="0.1"
                                value={aiTemperature}
                                onChange={(e) => {
                                  const temp = parseFloat(e.target.value);
                                  setAiTemperature(temp);
                                  localStorage.setItem('taxsense_ai_temp', temp.toString());
                                }}
                                className="w-full accent-blue-600 dark:accent-blue-500 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-lg cursor-pointer"
                              />
                            </div>
                            <div className="flex justify-between text-[8px] text-slate-550 pl-0.5">
                              <span>Precise</span>
                              <span>Creative</span>
                            </div>
                          </div>
                        </div>

                        {/* Sidebar Behavior Settings */}
                        <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-800/80">
                          <span className="font-bold text-slate-900 dark:text-slate-200 block">Sidebar Behavior</span>
                          <div className="flex flex-col gap-2 pt-1">
                            <div className="grid grid-cols-3 gap-2">
                              {(['pinned', 'collapsed', 'auto_hover'] as const).map((behavior) => {
                                const isSelected = sidebarBehavior === behavior;
                                const label = behavior === 'pinned' ? 'Pinned' : behavior === 'collapsed' ? 'Collapsed' : 'Auto Hover';
                                return (
                                  <button
                                    key={behavior}
                                    type="button"
                                    onClick={() => setSidebarBehavior(behavior)}
                                    className={`py-2 px-2.5 rounded-xl border text-center font-bold text-[9.5px] uppercase tracking-wider transition-all duration-150 cursor-pointer ${isSelected
                                        ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 border-blue-500/30'
                                        : 'bg-slate-50 dark:bg-slate-950/20 border-slate-200 dark:border-slate-850 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900/40'
                                      }`}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                            <p className="text-[10px] text-slate-500 dark:text-slate-500 font-normal leading-normal pl-1">
                              {sidebarBehavior === 'pinned' && 'Sidebar is locked open.'}
                              {sidebarBehavior === 'collapsed' && 'Sidebar remains minimized (hover disabled).'}
                              {sidebarBehavior === 'auto_hover' && 'Hovering the collapsed sidebar expands it.'}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2.5 pt-3 border-t border-slate-200 dark:border-slate-800/80">
                          <span className="font-bold text-slate-400 dark:text-slate-500 block uppercase tracking-wider text-[9px] font-mono">Support & Documentation</span>
                          <div className="flex flex-col gap-2 font-semibold pl-1">
                            <a href="#" className="text-slate-650 dark:text-slate-450 hover:text-emerald-600 dark:hover:text-emerald-450 transition-colors flex items-center gap-1.5 w-fit">
                              <span>Privacy Sandbox Policy</span>
                              <ArrowRight className="w-3 h-3 text-slate-400 dark:text-slate-600" />
                            </a>
                            <a href="#" className="text-slate-650 dark:text-slate-450 hover:text-emerald-600 dark:hover:text-emerald-450 transition-colors flex items-center gap-1.5 w-fit">
                              <span>Section 139(1) Filing Guide</span>
                              <ArrowRight className="w-3 h-3 text-slate-400 dark:text-slate-600" />
                            </a>
                            <a href="#" className="text-slate-650 dark:text-slate-450 hover:text-emerald-600 dark:hover:text-emerald-450 transition-colors flex items-center gap-1.5 w-fit">
                              <span>Income Tax Department APIs documentation</span>
                              <ArrowRight className="w-3 h-3 text-slate-400 dark:text-slate-600" />
                            </a>
                          </div>
                        </div>

                        <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-800/80">
                          <span className="font-bold text-red-600 dark:text-red-400 block">Danger Zone</span>
                          <div className="flex gap-3">
                            <button
                              onClick={() => {
                                clearFilingHistory();
                                setIsSettingsOpen(false);
                              }}
                              className="flex-1 py-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/20 dark:hover:bg-red-900/30 border border-red-200 dark:border-red-500/20 hover:border-red-300 dark:hover:border-red-500/40 text-red-600 dark:text-red-400 font-bold rounded-xl cursor-pointer text-center select-none active:scale-95 transition-all text-[11px]"
                            >
                              Clear archives history
                            </button>
                            {authMode === 'GOOGLE' && !isDeleteConfirmOpen && (
                              <button
                                type="button"
                                onClick={() => setIsDeleteConfirmOpen(true)}
                                className="flex-1 py-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/20 dark:hover:bg-red-900/30 border border-red-200 dark:border-red-500/20 hover:border-red-300 dark:hover:border-red-500/40 text-red-600 dark:text-red-400 font-bold rounded-xl cursor-pointer text-center select-none active:scale-95 transition-all text-[11px]"
                              >
                                Delete my saved data
                              </button>
                            )}
                          </div>
                          {authMode === 'GOOGLE' && isDeleteConfirmOpen && (
                            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-500/20 space-y-2.5">
                              <p className="text-[11px] text-red-700 dark:text-red-300 font-medium leading-relaxed">
                                This deletes your saved tax data from our servers and signs you out. It cannot be undone.
                              </p>
                              <div className="flex gap-2.5">
                                <button
                                  type="button"
                                  disabled={isDeletingSavedData}
                                  onClick={handleDeleteSavedData}
                                  className="flex-1 py-2 bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl cursor-pointer text-center select-none active:scale-95 transition-all text-[11px]"
                                >
                                  {isDeletingSavedData ? 'Deleting...' : 'Delete'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeletingSavedData}
                                  onClick={() => setIsDeleteConfirmOpen(false)}
                                  className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 dark:text-slate-300 font-bold rounded-xl cursor-pointer text-center select-none active:scale-95 transition-all text-[11px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Filing Completion Celebration Overlay Modal */}
              <AnimatePresence>
                {showCelebration && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.25 }}
                    className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 dark:bg-black/80 backdrop-blur-md select-none"
                  >
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.95 }}
                      transition={{ duration: 0.25 }}
                      className="text-center space-y-6 max-w-md w-full p-8 bg-white/95 dark:bg-[#0B1020]/95 border border-slate-200/80 dark:border-white/10 rounded-3xl relative overflow-hidden shadow-2xl backdrop-blur-2xl text-slate-900 dark:text-white"
                    >
                      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[300px] h-[300px] bg-emerald-500/10 blur-[80px] rounded-full pointer-events-none" />

                      <div className="w-16 h-16 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center justify-center mx-auto mb-2 animate-bounce shadow-inner">
                        <CheckCircle className="w-9 h-9 text-emerald-600 dark:text-emerald-400" />
                      </div>

                      <div className="space-y-2 z-10 relative">
                        <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">ITR Return Logged Successfully!</h2>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed font-medium">
                          Your filing draft has been compiled, checked against AY 2026-27 rules, and saved to this browser database.
                        </p>
                      </div>

                      <button
                        onClick={() => {
                          setShowCelebration(false);
                          setGuidedFilingStep(1);
                          navigateToStep(10); // Route directly to Timeline Archives (Stage 10)
                        }}
                        className="w-full py-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white font-bold rounded-xl text-xs uppercase tracking-wider transition-all cursor-pointer shadow-lg shadow-emerald-500/20 select-none active:scale-95 block z-10 relative"
                      >
                        View Timeline history
                      </button>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>

            </div>
          );
        })()}

      </Suspense>

      {/* Toast Notification Container */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 15, scale: 0.95 }}
            transition={{ type: "spring", stiffness: 350, damping: 25 }}
            className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-3 px-5 py-3 rounded-xl bg-[#0E131B]/90 border border-red-500/20 backdrop-blur-md shadow-2xl text-xs font-semibold text-slate-200"
          >
            <span className="flex h-2 w-2 rounded-full bg-red-500 animate-pulse" />
            <span>{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <FilingGuide isOpen={isFilingGuideOpen} onClose={() => setIsFilingGuideOpen(false)} />

      {/* Ledger document preview modal */}
      <DocumentPreviewModal
        isOpen={activePreviewDoc !== null}
        onClose={() => setActivePreviewDoc(null)}
        document={activePreviewDoc || {}}
      />

      {/* Save Progress Confirmation Modal */}
      <AnimatePresence>
        {showSaveProgressModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-md"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ type: 'spring', stiffness: 300, damping: 25 }}
              className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/[0.08] rounded-3xl p-6 shadow-2xl space-y-5 text-left relative overflow-hidden"
            >
              {/* Glow Background Accent */}
              <div className="absolute top-0 right-0 w-48 h-48 bg-blue-600/10 blur-[60px] rounded-full pointer-events-none" />

              <div className="flex items-start justify-between">
                <div className="w-11 h-11 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                  <ShieldCheck className="w-5.5 h-5.5" />
                </div>
                <button
                  onClick={() => setShowSaveProgressModal(false)}
                  className="p-1 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer transition-colors"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-1.5">
                <h3 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                  Save Your Tax Filing Progress?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  You are currently analyzing taxes in a temporary Guest Session. Sign in with Google to save your session, document extractions, and AI chat history permanently across all devices.
                </p>
              </div>

              <div className="p-3 rounded-xl bg-slate-100/60 dark:bg-white/[0.02] border border-slate-200/80 dark:border-white/[0.04] space-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                <div className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                  <Lock className="w-3 h-3 text-slate-500" />
                  <span>Zero Access Policy</span>
                </div>
                <p className="text-[10.5px]">TaxSense only verifies your identity via Google. We never access your Gmail, Google Drive, or personal files.</p>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  onClick={() => setShowSaveProgressModal(false)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  Continue as Guest
                </button>
                <button
                  onClick={() => {
                    setShowSaveProgressModal(false);
                    handleGoogleSignIn();
                  }}
                  disabled={googleGsiState === 'loading'}
                  className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-xl text-xs transition-all cursor-pointer shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2"
                >
                  <svg className="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                  </svg>
                  <span>Sign In with Google</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* "What-If" Interactive Tax Simulator Modal */}
      <Suspense fallback={null}>
        <WhatIfSimulatorModal
          isOpen={isWhatIfOpen}
          onClose={() => setIsWhatIfOpen(false)}
        />
      </Suspense>

      {/* PDF Tax Computation Statement Exporter Modal */}
      <Suspense fallback={null}>
        <PDFComputationExporter
          isOpen={isPdfModalOpen}
          onClose={() => setIsPdfModalOpen(false)}
        />
      </Suspense>

      {/* Global ⌘K Command Palette Modal */}
      <Suspense fallback={null}>
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onNavigateStep={navigateToStep}
        onOpenWhatIf={() => setIsWhatIfOpen(true)}
        onOpenPdf={() => setIsPdfModalOpen(true)}
      />
      </Suspense>

    </div>
  );
}

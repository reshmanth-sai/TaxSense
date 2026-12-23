import React, { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutDashboard,
  Award,
  ListTodo,
  FileUp,
  BrainCircuit,
  History,
  Settings,
  AlertCircle,
  Sun,
  Moon,
  Laptop,
  SlidersHorizontal,
  BookOpen
} from 'lucide-react';
import { useSidebarStore, SidebarTheme } from './useSidebarStore';
import { SidebarHeader } from './SidebarHeader';
import { SidebarItem } from './SidebarItem';
import { UserProfile } from './UserProfile';
import { SearchModal } from './SearchModal';
import { FamilyProfileSwitcher } from '../profile/FamilyProfileSwitcher';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useDialog } from '../../hooks/useDialog';

interface SidebarProps {
  activeStep: number;
  setActiveStep: (step: number) => void;
  taxCalculationResult: { savings: number; recommendedRegime: string };
  taxData: { grossSalary: number; tdsDeducted: number; deduction80C: number; deduction80D: number; hraExemption: number; section24b: number };
  ingestionState: string;
  backgroundStatusMessage: string;
  backgroundProgress: number;
  authMode: 'GOOGLE' | 'PAN' | 'GUEST';
  sessionTimeLeft: number;
  user: any;
  incomeProfile: any;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
  onLogout: () => void;
  onGoogleSignIn: () => void;
  onOpenWhatIf?: () => void;
  onOpenFilingGuide?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeStep,
  setActiveStep,
  taxCalculationResult,
  taxData,
  ingestionState,
  backgroundStatusMessage,
  backgroundProgress,
  authMode,
  sessionTimeLeft,
  user,
  incomeProfile,
  isSettingsOpen,
  setIsSettingsOpen,
  onLogout,
  onGoogleSignIn,
  onOpenWhatIf,
  onOpenFilingGuide
}) => {
  const isCollapsed = useSidebarStore((state) => state.isCollapsed);
  const sidebarBehavior = useSidebarStore((state) => state.sidebarBehavior);
  const setCollapsed = useSidebarStore((state) => state.setCollapsed);
  const toggleCollapsed = useSidebarStore((state) => state.toggleCollapsed);
  const isMobileOpen = useSidebarStore((state) => state.isMobileOpen);
  const setMobileOpen = useSidebarStore((state) => state.setMobileOpen);
  const theme = useSidebarStore((state) => state.theme);
  const setTheme = useSidebarStore((state) => state.setTheme);

  const isMobile = useIsMobile();
  const isMobileDrawerOpen = isMobile && isMobileOpen;
  const closeMobileDrawer = React.useCallback(() => setMobileOpen(false), [setMobileOpen]);
  const mobileDrawerRef = useDialog<HTMLElement>(isMobileDrawerOpen, closeMobileDrawer);

  // Debounced hover state
  const [isHoverActive, setIsHoverActive] = useState(false);
  const enterTimer = useRef<NodeJS.Timeout | null>(null);
  const leaveTimer = useRef<NodeJS.Timeout | null>(null);

  // Reset hover state when behavior changes
  useEffect(() => {
    setIsHoverActive(false);
  }, [sidebarBehavior]);

  // React's leave event is lost when the node under the pointer is redrawn as it leaves, so we track where the pointer is instead.
  useEffect(() => {
    if (sidebarBehavior !== 'auto_hover') return;

    const clearTimer = (timerRef: typeof enterTimer) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const scheduleLeave = () => {
      clearTimer(enterTimer);
      if (!leaveTimer.current) {
        leaveTimer.current = setTimeout(() => {
          setIsHoverActive(false);
          leaveTimer.current = null;
        }, 400);
      }
    };

    const handlePointerOver = (event: PointerEvent) => {
      if (window.innerWidth < 1024) return;
      const isInside = mobileDrawerRef.current?.contains(event.target as Node);
      if (isInside) {
        clearTimer(leaveTimer);
        if (!enterTimer.current) {
          enterTimer.current = setTimeout(() => {
            setIsHoverActive(true);
            enterTimer.current = null;
          }, 200);
        }
      } else {
        scheduleLeave();
      }
    };

    const handlePointerOut = (event: PointerEvent) => {
      if (window.innerWidth < 1024) return;
      if (event.relatedTarget === null) {
        scheduleLeave();
      }
    };

    document.addEventListener('pointerover', handlePointerOver);
    document.addEventListener('pointerout', handlePointerOut);

    return () => {
      document.removeEventListener('pointerover', handlePointerOver);
      document.removeEventListener('pointerout', handlePointerOut);
      clearTimer(enterTimer);
      clearTimer(leaveTimer);
    };
  }, [sidebarBehavior]);

  // Responsive layout tracking (runs on window resize only)
  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth;
      if (width >= 768 && width < 1024) {
        setCollapsed(true);
      } else if (width >= 1024) {
        if (sidebarBehavior === 'pinned') {
          setCollapsed(false);
        } else {
          setCollapsed(true);
        }
      }
      if (width >= 768) {
        setMobileOpen(false);
      }
    };

    handleResize();
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, [setCollapsed, setMobileOpen, sidebarBehavior]);

  // Global key listener for Ctrl+B
  useEffect(() => {
    const handleGlobalKeys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleCollapsed();
      }
    };

    window.addEventListener('keydown', handleGlobalKeys);
    return () => window.removeEventListener('keydown', handleGlobalKeys);
  }, [toggleCollapsed]);

  // Menu Keyboard navigation (Up/Down arrow key focus)
  const handleNavKeyDown = (e: React.KeyboardEvent) => {
    const active = document.activeElement;
    if (!active) return;

    const container = active.closest('.sidebar-nav-container');
    if (!container) return;

    const items = Array.from(
      container.querySelectorAll('button, [tabIndex="0"]')
    ) as HTMLElement[];

    if (items.length === 0) return;
    const index = items.indexOf(active as HTMLElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIndex = (index + 1) % items.length;
      items[nextIndex]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIndex = (index - 1 + items.length) % items.length;
      items[prevIndex]?.focus();
    }
  };

  // Visual expansion state (Unifies manual collapse/expand with hover expansion)
  const isExpandedVisual = isMobile
    ? true
    : (sidebarBehavior === 'pinned' || (sidebarBehavior === 'auto_hover' && isHoverActive));

  // Navigation action wrappers that auto-dismiss mobile drawer
  const handleItemNav = (step: number) => {
    setActiveStep(step);
    if (isMobile) {
      setMobileOpen(false);
    }
  };

  const handleItemAction = (action?: () => void) => {
    if (action) action();
    if (isMobile) {
      setMobileOpen(false);
    }
  };

  return (
    <>
      {/* Spacer to reserve layout space on desktop and prevent layout shifts on hover */}
      {!isMobile && (
        <motion.div
          className="hidden md:block shrink-0"
          animate={{ width: sidebarBehavior === 'pinned' ? 228 : 60 }}
          transition={{ type: 'spring', stiffness: 220, damping: 26 }}
        />
      )}

      {/* Mobile Backdrop Overlay */}
      <AnimatePresence>
        {isMobile && isMobileOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 bg-[#060A10]/80 backdrop-blur-sm z-40 md:hidden cursor-pointer"
          />
        )}
      </AnimatePresence>

      {/* Main Sidebar Panel */}
      <motion.aside
        ref={mobileDrawerRef}
        inert={isMobile && !isMobileOpen}
        role={isMobileDrawerOpen ? 'dialog' : undefined}
        aria-modal={isMobileDrawerOpen ? true : undefined}
        aria-label={isMobileDrawerOpen ? 'Navigation' : undefined}
        initial={false}
        animate={isMobile ? {
          width: 280,
          x: isMobileOpen ? 0 : -300
        } : {
          width: isExpandedVisual ? 220 : 60,
          x: 0
        }}
        transition={{ type: 'spring', stiffness: 260, damping: 28 }}
        className={`glass-sidebar-blur flex flex-col justify-between shrink-0 font-sans z-50 overflow-hidden ${
          isMobile
            ? 'fixed top-0 bottom-0 left-0 h-screen w-[280px] rounded-r-3xl shadow-2xl border-r border-slate-200/80 dark:border-white/[0.08] bg-white/95 dark:bg-[#0c121e]/95 backdrop-blur-2xl'
            : 'fixed top-3 bottom-3 left-3 h-[calc(100vh-24px)] rounded-3xl z-40'
        }`}
      >
        {/* Top Scrollable Navigation Section */}
        <div className="flex flex-col flex-1 min-h-0">
          {/* Header & Logo Section */}
          <SidebarHeader isExpanded={isExpandedVisual} />

          {/* Collapsible Groups & Navigation */}
          <div 
            onKeyDown={handleNavKeyDown} 
            className={`flex-1 ${isExpandedVisual ? 'overflow-y-auto' : 'overflow-hidden'} overflow-x-hidden p-2.5 space-y-3 sidebar-nav-container scrollbar-none`}
          >
            {isExpandedVisual && (
              <div className="px-1 pb-2">
                <FamilyProfileSwitcher compact={true} />
              </div>
            )}
            {/* Workspace Category */}
            <nav aria-label="Workspace" className="space-y-1">
              <motion.span
                initial={false}
                animate={{ opacity: isExpandedVisual ? 1 : 0, height: isExpandedVisual ? 'auto' : 0 }}
                transition={{ duration: 0.15 }}
                className="block px-3 pb-1 text-[8.5px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 overflow-hidden whitespace-nowrap"
              >
                Workspace
              </motion.span>
              <SidebarItem
                label="Dashboard"
                icon={LayoutDashboard}
                isActive={activeStep === 11}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemNav(11)}
                isPrimary={true}
              />
              <SidebarItem
                label="Optimize"
                icon={Award}
                isActive={activeStep === 5}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemNav(5)}
                isPrimary={true}
              />
              <SidebarItem
                label="Tax Return"
                icon={ListTodo}
                isActive={activeStep === 6}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemNav(6)}
                isPrimary={true}
              />
            </nav>

            {isExpandedVisual ? (
              <div className="mx-2 h-px bg-slate-200/40 dark:bg-white/[0.03]" />
            ) : (
              <div className="w-6 h-px bg-slate-200/40 dark:bg-white/[0.03] mx-auto my-1" />
            )}

            {/* AI Category */}
            <nav aria-label="AI Intelligence" className="space-y-1">
              <motion.span
                initial={false}
                animate={{ opacity: isExpandedVisual ? 1 : 0, height: isExpandedVisual ? 'auto' : 0 }}
                transition={{ duration: 0.15 }}
                className="block px-3 pb-1 text-[8.5px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 overflow-hidden whitespace-nowrap"
              >
                AI Intelligence
              </motion.span>
              <SidebarItem
                label="AI Copilot"
                icon={BrainCircuit}
                isActive={activeStep === 4}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemNav(4)}
              />
              <SidebarItem
                label="What-if Simulator"
                icon={SlidersHorizontal}
                isActive={false}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemAction(onOpenWhatIf)}
              />
            </nav>

            {isExpandedVisual ? (
              <div className="mx-2 h-px bg-slate-200/40 dark:bg-white/[0.03]" />
            ) : (
              <div className="w-6 h-px bg-slate-200/40 dark:bg-white/[0.03] mx-auto my-1" />
            )}

            {/* Documents & Reports Category */}
            <nav aria-label="Documents & Reports" className="space-y-1">
              <motion.span
                initial={false}
                animate={{ opacity: isExpandedVisual ? 1 : 0, height: isExpandedVisual ? 'auto' : 0 }}
                transition={{ duration: 0.15 }}
                className="block px-3 pb-1 text-[8.5px] font-extrabold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400 overflow-hidden whitespace-nowrap"
              >
                Documents & Reports
              </motion.span>
              <SidebarItem
                label="Document Vault"
                icon={FileUp}
                isActive={activeStep === 3}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemNav(3)}
              />
              <SidebarItem
                label="Export & Reports"
                icon={History}
                isActive={activeStep === 10}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemNav(10)}
              />
              <SidebarItem
                label="Filing Guide"
                icon={BookOpen}
                isActive={false}
                isExpanded={isExpandedVisual}
                onClick={() => handleItemAction(onOpenFilingGuide)}
              />
            </nav>
          </div>
        </div>

        {/* Bottom Panel (Fixed in place, never cut off) */}
        <div className="p-2.5 space-y-2.5 bg-transparent shrink-0">
          {/* Guest Session Status Widget */}
          {authMode === 'GUEST' && (
            isCollapsed && !isExpandedVisual ? (
              <div className="relative group/guest-item flex justify-center">
                <button
                  onClick={() => handleItemAction(onGoogleSignIn)}
                  aria-label="Guest session: click to sign in"
                  className="w-9 h-9 flex items-center justify-center bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/25 hover:bg-amber-500/20 rounded-xl text-amber-600 dark:text-amber-400 transition-all cursor-pointer focus:outline-none focus:ring-1 focus:ring-amber-500/50 shadow-xs"
                >
                  <AlertCircle className="w-4 h-4 text-amber-500 animate-pulse" />
                </button>
                <div className="absolute left-full ml-3 top-1/2 -translate-y-1/2 px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/[0.08] backdrop-blur-md text-slate-900 dark:text-slate-100 text-[10px] font-bold uppercase tracking-wider rounded-lg shadow-2xl opacity-0 scale-95 group-hover/guest-item:opacity-100 group-hover/guest-item:scale-100 transition-all duration-200 pointer-events-none whitespace-nowrap z-50">
                  Guest Session - Click to Sign In
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2.5 rounded-xl border border-slate-200/40 dark:border-white/[0.025] bg-slate-100/20 dark:bg-white/[0.008] px-2.5 py-2.5 text-left">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/80 animate-pulse shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-[8.5px] font-bold text-slate-500 dark:text-slate-400/80 uppercase tracking-widest leading-none">
                    Guest Session
                  </div>
                  <div className="mt-1 text-[9px] text-slate-600 dark:text-slate-400 font-semibold leading-none">
                    Expires in <span className="font-mono text-slate-700 dark:text-slate-400 font-bold">{Math.floor(sessionTimeLeft / 60)}:{(sessionTimeLeft % 60).toString().padStart(2, '0')}</span>
                  </div>
                </div>
                <button
                  onClick={() => handleItemAction(onGoogleSignIn)}
                  className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 text-white font-bold rounded-lg text-[8px] uppercase tracking-wider cursor-pointer transition-colors shadow-sm"
                >
                  Sign In
                </button>
              </div>
            )
          )}

          {/* System settings and theme switcher group */}
          <div className="space-y-1">
            {/* Collapsed Group title */}
            <motion.span
              initial={false}
              animate={{ opacity: isExpandedVisual ? 1 : 0, height: isExpandedVisual ? 'auto' : 0 }}
              transition={{ duration: 0.15 }}
              className="text-[8.5px] text-slate-500 dark:text-slate-400 font-bold uppercase tracking-[0.15em] block px-3 mb-1.5 select-none overflow-hidden whitespace-nowrap"
            >
              System
            </motion.span>

            {/* Settings Trigger Item */}
            <SidebarItem
              label="Settings & Sandbox"
              icon={Settings}
              isActive={isSettingsOpen}
              isExpanded={isExpandedVisual}
              onClick={() => handleItemAction(() => setIsSettingsOpen(true))}
              showFavoriteOption={false}
            />

            {/* Dynamic Inline Theme Switcher */}
            <motion.div
              initial={false}
              animate={{ opacity: isExpandedVisual ? 1 : 0, height: isExpandedVisual ? 'auto' : 0 }}
              transition={{ duration: 0.15 }}
              className="overflow-hidden"
            >
              <div className="flex items-center justify-between px-3 py-2.5 mt-1.5 bg-slate-100/20 dark:bg-white/[0.008] border border-slate-200/40 dark:border-white/[0.015] rounded-xl text-[10px] text-slate-600 dark:text-slate-400 select-none">
                <span className="font-semibold">Interface Theme</span>
                <div className="flex items-center gap-1 bg-slate-200/40 dark:bg-slate-900/30 p-0.5 border border-slate-300/40 dark:border-white/[0.02] rounded-lg">
                  {(['light', 'dark', 'system'] as SidebarTheme[]).map((t) => {
                    const isSelected = theme === t;
                    const Icon = t === 'light' ? Sun : t === 'dark' ? Moon : Laptop;
                    return (
                      <button
                        key={t}
                        onClick={() => setTheme(t)}
                        title={`Select ${t} theme`}
                        className={`p-1 rounded cursor-pointer transition-all duration-155 focus:outline-none ${isSelected
                            ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400 border border-blue-500/15'
                            : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                          }`}
                      >
                        <Icon className="w-3 h-3" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          </div>

          {/* Divider */}
          {isExpandedVisual ? (
            <div className="h-px bg-slate-200/40 dark:bg-white/[0.03] mx-0.5" />
          ) : (
            <div className="w-6 h-px bg-slate-200/40 dark:bg-white/[0.03] mx-auto" />
          )}

          {/* User profile section */}
          <UserProfile
            isExpanded={isExpandedVisual}
            user={user}
            incomeProfile={incomeProfile}
            authMode={authMode}
            onLogout={onLogout}
          />
        </div>
      </motion.aside>

      {/* Ctrl+K Search Overlay Modal */}
      <SearchModal
        activeStep={activeStep}
        setActiveStep={setActiveStep}
        setIsSettingsOpen={setIsSettingsOpen}
      />
    </>
  );
};

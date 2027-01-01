import { useLang } from '@/lib/i18n';
import { lazy, Suspense, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Route, Router as WouterRouter, Switch, useLocation } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Shell } from '@/components/shell';
import { HubProvider } from '@/lib/hub';
import { KeysProvider } from '@/lib/keys';
import { WalletProvider } from '@/lib/wallet-connect';
import CheckPage from '@/pages/check';
import Chains from '@/pages/chains';
import Home from '@/pages/home';
import How from '@/pages/how';
import Hub from '@/pages/hub';
import HubProjectPage from '@/pages/hub-project';
import Lab from '@/pages/lab';
import NotFound from '@/pages/not-found';

// The wallet library is only needed here.
const AgentPage = lazy(() => import('@/pages/agent'));

const AgentClassicPage = lazy(() => import('@/pages/agent-classic'));
const WalletPage = lazy(() => import('@/pages/wallet'));
const VerifyPage = lazy(() => import('@/pages/verify'));
const LaunchpadPage = lazy(() => import('@/pages/launchpad'));
const LaunchPage = lazy(() => import('@/pages/launch'));
const LaunchSandboxPage = lazy(() => import('@/pages/launch-sandbox'));
const LaunchJudgesPage = lazy(() => import('@/pages/launch-judges'));
const FastLanePage = lazy(() => import('@/pages/fastlane'));
const OrbitPage = lazy(() => import('@/pages/orbit'));
const SdkPage = lazy(() => import('@/pages/sdk'));
const DevelopersPage = lazy(() => import('@/pages/developers'));
const MuaPage = lazy(() => import('@/pages/mua'));
const MuaCirclePage = lazy(() => import('@/pages/mua-circle'));
const MuaSandboxPage = lazy(() => import('@/pages/mua-sandbox'));
const MuaJudgesPage = lazy(() => import('@/pages/mua-judges'));
const ProfilePage = lazy(() => import('@/pages/profile'));
const BurnsPage = lazy(() => import('@/pages/burns'));
const NftPage = lazy(() => import('@/pages/nft'));
const DocsPage = lazy(() => import('@/pages/docs'));
const AdminRewardsPage = lazy(() => import('@/pages/admin-rewards'));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});

function Loading() {
  const { t } = useLang();
  return <>{t('Loading…', 'Loading…', '加载中…')}</>;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <HubProvider>
        <KeysProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <WalletProvider>
          <Shell>
            <RoutedErrorBoundary>
              <Switch>
                <Route path="/" component={Home} />
                <Route path="/agent">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><AgentPage /></Suspense>
                </Route>
                <Route path="/agent/classic">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><AgentClassicPage /></Suspense>
                </Route>
                <Route path="/wallet">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><WalletPage /></Suspense>
                </Route>
                <Route path="/verify">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><VerifyPage /></Suspense>
                </Route>
                <Route path="/launchpad">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><LaunchpadPage tab="quantum" /></Suspense>
                </Route>
                <Route path="/launch">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><LaunchPage /></Suspense>
                </Route>
                <Route path="/launch/sandbox">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><LaunchSandboxPage /></Suspense>
                </Route>
                <Route path="/launch/judges">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><LaunchJudgesPage /></Suspense>
                </Route>
                <Route path="/presale">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><LaunchpadPage tab="presale" /></Suspense>
                </Route>
                <Route path="/sdk">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><SdkPage /></Suspense>
                </Route>
                <Route path="/developers">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><DevelopersPage /></Suspense>
                </Route>
                <Route path="/mua">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><MuaPage /></Suspense>
                </Route>
                <Route path="/mua/judges">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><MuaJudgesPage /></Suspense>
                </Route>
                <Route path="/mua/sandbox">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><MuaSandboxPage /></Suspense>
                </Route>
                <Route path="/mua/:id">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><MuaCirclePage /></Suspense>
                </Route>
                <Route path="/profile">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><ProfilePage /></Suspense>
                </Route>
                <Route path="/orbit">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><OrbitPage /></Suspense>
                </Route>
                <Route path="/fastlane">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><FastLanePage /></Suspense>
                </Route>
                <Route path="/burns">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><BurnsPage /></Suspense>
                </Route>
                <Route path="/nft">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><NftPage /></Suspense>
                </Route>
                <Route path="/docs">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><DocsPage /></Suspense>
                </Route>
                <Route path="/admin/rewards">
                  <Suspense fallback={<p className="wrap py-20" role="status"><Loading /></p>}><AdminRewardsPage /></Suspense>
                </Route>
                <Route path="/lab" component={Lab} />
                <Route path="/check" component={CheckPage} />
                <Route path="/chains" component={Chains} />
                <Route path="/how" component={How} />
                <Route path="/hub" component={Hub} />
                <Route path="/hub/:id" component={HubProjectPage} />
                <Route component={NotFound} />
              </Switch>
            </RoutedErrorBoundary>
          </Shell>
          </WalletProvider>
        </WouterRouter>
        </KeysProvider>
      </HubProvider>
    </QueryClientProvider>
  );
}

export default App;

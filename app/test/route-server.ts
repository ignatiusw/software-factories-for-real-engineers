import { createElement, type ComponentType } from "react";
import { renderToString } from "react-dom/server";
import {
  createRequestHandler,
  Outlet,
  ServerRouter,
  UNSAFE_withComponentProps as withComponentProps,
  UNSAFE_withErrorBoundaryProps as withErrorBoundaryProps,
  type ServerBuild,
} from "react-router";

type RoutePage = Parameters<typeof withComponentProps>[0];
type RouteErrorPage = Parameters<typeof withErrorBoundaryProps>[0];

type TestRoute = {
  id: string;
  path: string;
  /** Everything the route's file exports. */
  module: {
    // "never", because each route's component asks for its own params.
    default?: ComponentType<never>;
    ErrorBoundary?: ComponentType<never>;
    [name: string]: unknown;
  };
};

/**
 * React Router's own server, with only these routes under an empty root. It
 * decides which requests from other websites to refuse, and that depends on what
 * a route exports.
 */
export function createRouteServer(routes: TestRoute[]) {
  const all = [
    { id: "root", path: "", module: { default: () => createElement(Outlet) } },
    ...routes.map((route) => ({
      ...route,
      parentId: "root",
      module: withPropsFromRouter(route.module),
    })),
  ];

  const build = {
    ssr: true,
    isSpaMode: false,
    basename: "/",
    publicPath: "/",
    assetsBuildDirectory: "",
    future: {},
    prerender: [],
    routeDiscovery: { mode: "initial" },
    routes: Object.fromEntries(all.map((route) => [route.id, route])),
    assets: {
      version: "test",
      url: "",
      entry: { module: "", imports: [] },
      routes: Object.fromEntries(
        all.map(({ module: _, ...route }) => [
          route.id,
          { ...route, module: "", hasLoader: route.id !== "root" },
        ])
      ),
    },
    entry: {
      module: {
        default: (
          request: Request,
          status: number,
          headers: Headers,
          context: Parameters<typeof ServerRouter>[0]["context"]
        ) =>
          new Response(
            renderToString(
              createElement(ServerRouter, { context, url: request.url })
            ),
            { status, headers }
          ),
      },
    },
  };
  // Leaves out what only a real build has.
  return createRequestHandler(build as unknown as ServerBuild, "test");
}

/** As React Router's Vite plugin does when it builds a page. */
function withPropsFromRouter(module: TestRoute["module"]) {
  const { default: Page, ErrorBoundary } = module;
  return {
    ...module,
    ...(Page && { default: withComponentProps(Page as RoutePage) }),
    ...(ErrorBoundary && {
      ErrorBoundary: withErrorBoundaryProps(ErrorBoundary as RouteErrorPage),
    }),
  };
}

// Messages dans la coque (ADR de DIASPORA.GA du 30/11/2026) : la présentation « workspace » de
// Messages, sur déclaration seulement, et la dérivation unique que lit chaque surface de la messagerie.
import { createElement, type FunctionComponent } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

// Le paquet reste testé en node : l'effet d'initialisation du fournisseur passe tout de suite.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: <T,>() => ["antsia" as T, () => undefined] as const,
  useEffect: () => undefined,
}))

import type { Id } from "./engine"
import { engineMessagesLayout as fromSurfacePath } from "./messages-presentation"
import {
  engineMessagesLayout,
  NetworkProvider,
  resolveEngineMessagesPresentation,
  useNetwork,
  type EngineMessagesPresentation,
  type EngineRoutes,
} from "./network"

const routes: EngineRoutes = {
  home: () => "/fil", messages: () => "/messages", stories: () => "/actus",
  profile: handle => `/profil/${handle}`, page: handle => `/page/${handle}`,
  conference: sessionId => `/conference/${sessionId}`,
}

describe("resolveEngineMessagesPresentation — la page hébergée sur déclaration seulement", () => {
  it("garde les briques sans déclaration ou avec une valeur inconnue (antsia.ga inchangée)", () => {
    expect(resolveEngineMessagesPresentation(undefined)).toBe("bricks")
    expect(resolveEngineMessagesPresentation("bricks")).toBe("bricks")
    expect(resolveEngineMessagesPresentation("page" as unknown as EngineMessagesPresentation)).toBe("bricks")
  })

  it("retient « workspace » sur demande explicite de l'application", () => {
    expect(resolveEngineMessagesPresentation("workspace")).toBe("workspace")
  })
})

describe("engineMessagesLayout — vues, espace de travail, hébergement", () => {
  it.each([
    // [présentation, navigation retenue, géométrie retenue] → [vues, espace, hébergée]
    [undefined, "volets", "classic", false, false, false],
    [undefined, "destinations", "classic", true, false, false],
    [undefined, "destinations", "adaptive", true, true, false],
    ["bricks", "destinations", "adaptive", true, true, false],
    ["workspace", "volets", "classic", true, true, true],
    ["workspace", "destinations", "classic", true, true, true],
    ["workspace", "destinations", "adaptive", true, true, true],
  ] as const)("%s · %s · %s → vues %s, espace %s, hébergée %s", (messagesPresentation, navigation, navigationLayout, views, workspace, hosted) => {
    expect(engineMessagesLayout({ messagesPresentation, navigation, navigationLayout })).toEqual({ views, workspace, hosted })
  })

  it("une valeur inconnue ne déclare rien : la messagerie historique", () => {
    expect(engineMessagesLayout({ messagesPresentation: "page" as unknown as EngineMessagesPresentation, navigation: "volets" })).toEqual({ views: false, workspace: false, hosted: false })
  })

  it("une seule dérivation : le chemin pur des surfaces et la réexportation du réseau sont la même fonction", () => {
    expect(fromSurfacePath).toBe(engineMessagesLayout)
  })
})

describe("NetworkProvider — la présentation de Messages dans le contexte", () => {
  function Probe() {
    const network = useNetwork()
    return createElement("output", null, `${network.messagesPresentation}|${network.navigation}`)
  }
  // Le fournisseur, ses enfants passés en argument de `createElement` (fichier sans JSX).
  const Provider = NetworkProvider as FunctionComponent<Omit<Parameters<typeof NetworkProvider>[0], "children">>
  function render(messagesPresentation?: EngineMessagesPresentation) {
    return renderToStaticMarkup(
      createElement(
        Provider,
        {
          networkId: "network-messages" as Id<"networks">,
          personId: "person-messages" as Id<"persons">,
          slug: "antsia",
          charte: "antsia",
          routes,
          ...(messagesPresentation === undefined ? {} : { messagesPresentation }),
        },
        createElement(Probe),
      ),
    )
  }

  it("absente : « bricks », et la navigation reste la sienne (rien ne change pour antsia.ga)", () => {
    expect(render()).toBe("<output>bricks|volets</output>")
  })

  it("déclarée : « workspace », sans toucher la navigation retenue (DIASPORA.GA garde ses volets)", () => {
    expect(render("workspace")).toBe("<output>workspace|volets</output>")
    expect(render("bricks")).toBe("<output>bricks|volets</output>")
  })
})

import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

// IM-09 : l'emplacement d'en-tête d'une conversation à deux, rempli par l'application.
// Le paquet reste testé en node : l'effet d'initialisation du fournisseur passe tout de suite.
vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useState: <T,>() => ["antsia" as T, () => undefined] as const,
  useEffect: () => undefined,
}))

import type { Id } from "./engine"
import { NetworkProvider, useNetwork, type EngineConversationCounterpartRenderer, type EngineRoutes } from "./network"

const routes: EngineRoutes = {
  home: () => "/fil", messages: () => "/messages", stories: () => "/actus",
  profile: handle => `/profil/${handle}`, page: handle => `/page/${handle}`,
  conference: sessionId => `/conference/${sessionId}`,
}

const Country: EngineConversationCounterpartRenderer = ({ handle }) => <span>{`pays de ${handle}`}</span>

/** Ce qu'une surface rend de l'emplacement, pour un correspondant donné. */
function Probe() {
  const { networkId, ConversationCounterpartRenderer: Slot } = useNetwork()
  return <output>{Slot ? <Slot networkId={networkId} handle="awa" /> : "rien"}</output>
}

function render(renderer?: EngineConversationCounterpartRenderer) {
  return renderToStaticMarkup(
    <NetworkProvider networkId={"network-im09" as Id<"networks">} personId={"person-im09" as Id<"persons">}
      slug="antsia" charte="antsia" routes={routes} {...(renderer === undefined ? {} : { ConversationCounterpartRenderer: renderer })}><Probe /></NetworkProvider>,
  )
}

describe("ConversationCounterpartRenderer — l'emplacement d'en-tête d'IM-09", () => {
  it("absent : rien n'est rendu (antsia.ga inchangé)", () => {
    expect(render()).toBe("<output>rien</output>")
  })
  it("déclaré : la surface le rend, avec le réseau courant et l'identifiant public du correspondant", () => {
    expect(render(Country)).toBe("<output><span>pays de awa</span></output>")
  })
})

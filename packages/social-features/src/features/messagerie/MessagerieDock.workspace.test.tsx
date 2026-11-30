// @vitest-environment jsdom
/**
 * Messages dans la coque (ADR de DIASPORA.GA du 30/11/2026) — la carte iCom du bureau sous la
 * présentation `"workspace"` : elle ne se rend pas sous l'adresse de la messagerie, n'y déclare
 * aucun hôte d'appel (la page porte le sien : jamais deux hôtes à la fois), et part rétractée
 * quand rien n'est mémorisé. Sans la déclaration, la carte historique reste la même.
 */
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
	pathname: "/fil",
	presentation: "workspace" as string | undefined,
	prefix: "dock-workspace-0:",
	register: vi.fn(() => vi.fn()),
	callsAvailable: true,
}))
vi.mock("@antsia/api/network", () => ({
	useNetwork: () => ({
		charte: "diaspora-ga",
		storagePrefix: state.prefix,
		networkId: "network-a",
		personId: "person-a",
		icomPro: false,
		// DIASPORA.GA : navigation par volets, géométrie historique.
		navigation: "volets",
		navigationLayout: "classic",
		messagesPresentation: state.presentation,
	}),
	useRoutes: () => ({ home: () => "/fil", messages: () => "/messages" }),
	useCallsAvailable: () => state.callsAvailable,
}))
vi.mock("@antsia/api/routing", () => ({
	usePathname: () => state.pathname,
	useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
	useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@antsia/ui/overlay", () => ({ useIsReseauMobile: () => false }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("../iappel/call-host-store", () => ({ registerCallHost: state.register, updateCallHostPose: vi.fn(), useCallHostMode: () => "none" }))
vi.mock("../iappel/use-voicemail-inbox", () => ({ useVoicemailInbox: () => ({ items: [], unreadCount: 0, truncated: false, isLoading: false, isError: false }) }))
vi.mock("../../shell/floating-surface/use-surface-drag", () => ({ useSurfaceDrag: () => ({ ref: { current: null }, style: {}, dragging: false, handleProps: {} }) }))
vi.mock("./messagerie-source", () => ({
	SOURCE_AGENT: { useThreads: () => ({ data: undefined }), useGroupThreads: () => ({ data: undefined }), useUnreadTotals: () => ({ total: { total: 0 } }) },
}))
vi.mock("./messagerie-styles", () => ({ MessagerieStyles: () => null }))
vi.mock("./MessagerieListView", () => ({ MessagerieListView: () => <p>Liste des discussions</p> }))
vi.mock("./MessagerieConversationView", () => ({ MessagerieConversationView: () => null }))
vi.mock("./MessagerieComposeView", () => ({ MessagerieComposeView: () => null }))
vi.mock("./MessagerieGroupeCompose", () => ({ MessagerieGroupeCompose: () => null }))
vi.mock("./MessagerieGroupeInvite", () => ({ MessagerieGroupeInvite: () => null }))
vi.mock("./IcomActusPanel", () => ({ IcomActusPanel: () => null }))
vi.mock("./IcomAppelJournal", () => ({ IcomAppelJournal: () => null }))
vi.mock("./IcomRelationsPanel", () => ({ IcomRelationsPanel: () => null }))

import { ICOM_AGENT_CALL_HOST_ID, MessagerieDock } from "./MessagerieDock"

/** Un réseau neuf par test : le magasin du dock relit l'état de CE préfixe, rien n'est mémorisé. */
let network = 0
beforeEach(() => {
	network += 1
	state.prefix = `dock-workspace-${network}:`
	state.pathname = "/fil"
	state.presentation = "workspace"
	state.callsAvailable = true
	state.register.mockClear()
	window.sessionStorage.clear()
})
afterEach(cleanup)

const collapseButton = () => screen.getByRole("button", { name: /messagerieDock\.(collapse|expand)/ })

describe("MessagerieDock — Messages hébergé par la coque de l'application (« workspace »)", () => {
	it("hors de la messagerie : la carte se rend, rétractée au départ, et déclare son hôte d'appel", () => {
		render(<MessagerieDock />)
		expect(screen.getByRole("complementary", { name: "messagerieDock.title" })).toBeTruthy()
		expect(collapseButton().getAttribute("aria-expanded")).toBe("false")
		expect(state.register).toHaveBeenCalledTimes(1)
		expect(state.register).toHaveBeenLastCalledWith(expect.objectContaining({ id: ICOM_AGENT_CALL_HOST_ID, pose: "compact" }))
	})

	it.each(["/messages", "/messages/chat/thread-a", "/messages/nouveau"])("sous %s : aucune carte, aucun second hôte d'appel (la page porte le sien)", (pathname) => {
		state.pathname = pathname
		const view = render(<MessagerieDock />)
		expect(view.container.innerHTML).toBe("")
		expect(screen.queryByRole("complementary")).toBeNull()
		expect(state.register).not.toHaveBeenCalled()
	})

	it("une adresse voisine (« /messages-sms ») n'est pas la messagerie : la carte reste", () => {
		state.pathname = "/messages-sms"
		render(<MessagerieDock />)
		expect(screen.getByRole("complementary", { name: "messagerieDock.title" })).toBeTruthy()
	})

	it("une carte que la personne a dépliée le reste : l'état mémorisé l'emporte", () => {
		window.sessionStorage.setItem(`${state.prefix}messagerie-dock:v6`, JSON.stringify({ v: 6, open: true, floating: false, view: { kind: "list" }, drafts: {}, media: {} }))
		render(<MessagerieDock />)
		expect(collapseButton().getAttribute("aria-expanded")).toBe("true")
	})
})

describe("MessagerieDock — la rangée d'onglets de la carte hébergée (« workspace »)", () => {
	/** La carte dépliée et à sa racine (la liste) : là où la rangée d'onglets se montre. */
	function openCard() {
		window.sessionStorage.setItem(`${state.prefix}messagerie-dock:v6`, JSON.stringify({ v: 6, open: true, floating: false, view: { kind: "list" }, drafts: {}, media: {} }))
	}

	it("appels fermés : une seule vue servie, ni la barre ni sa rangée dans la carte", () => {
		state.callsAvailable = false
		openCard()
		const view = render(<MessagerieDock />)
		expect(screen.getByText("Liste des discussions")).toBeTruthy()
		expect(screen.queryByRole("tablist")).toBeNull()
		expect(view.container.querySelector(".icom-tabs")).toBeNull()
	})

	it("appels proposés : deux vues, la rangée se rend avec ses deux onglets", () => {
		openCard()
		render(<MessagerieDock />)
		expect(screen.getAllByRole("tab")).toHaveLength(2)
	})
})

describe("MessagerieDock — sans la déclaration, la carte historique (antsia.ga, briques)", () => {
	it("sous l'adresse de la messagerie, navigation par volets : la carte reste, dépliée, et déclare son hôte", () => {
		state.presentation = undefined
		state.pathname = "/messages/chat/thread-a"
		render(<MessagerieDock />)
		expect(collapseButton().getAttribute("aria-expanded")).toBe("true")
		expect(state.register).toHaveBeenCalledTimes(1)
	})
})

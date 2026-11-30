// @vitest-environment jsdom
/**
 * Messages dans la coque (ADR de DIASPORA.GA du 30/11/2026) — l'aiguillage sous la présentation
 * `"workspace"` déclarée par l'application : la page en vues est servie SANS la navigation par
 * destinations (DIASPORA.GA garde ses volets), au téléphone comme au bureau, et jamais la
 * passerelle vers la carte détachée ; la mémoire de la liste suit la session.
 */
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
	mobile: false as boolean | null,
	navigation: "volets",
	messagesPresentation: "workspace" as string | undefined,
	networkId: "diaspora-ga",
	personId: "person-a",
}))
vi.mock("@antsia/ui/overlay", () => ({ useIsReseauMobile: () => state.mobile }))
// DIASPORA.GA : navigation par volets, géométrie historique (960 px) — jamais « adaptative ».
vi.mock("@antsia/api/network", () => ({ useNetwork: () => state, useNetworkNavigationLayout: () => ({ adaptive: false, mobile: state.mobile }) }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock("./IcomMessagesPage", () => ({
	IcomMessagesPage: ({ isMobile, conversationKey, compose, contextual }: { isMobile: boolean; conversationKey: string | null; compose?: string; contextual?: unknown }) => (
		<div data-testid="workspace-page" data-mobile={String(isMobile)} data-conversation={conversationKey ?? ""} data-compose={compose ?? ""} data-contextual={String(contextual !== undefined)} />
	),
}))
vi.mock("./MessagerieListPage", () => ({ MessagerieListPage: () => <div data-testid="legacy-list" /> }))
vi.mock("./MessagerieDesktopPage", () => ({ MessagerieDesktopPage: () => <div data-testid="legacy-desktop" /> }))
vi.mock("./MessagerieConversationPage", () => ({ MessagerieConversationPage: () => <div data-testid="legacy-conversation" /> }))
vi.mock("./MessagerieComposePage", () => ({ MessagerieComposePage: () => <div data-testid="legacy-compose" /> }))
vi.mock("./messagerie-styles", () => ({ MessagerieStyles: () => null }))

import { IcomListSessionBoundary, MessagesRoute } from "./MessagesRoute"
import { __resetListStatesForTests, messagerieListScope, readListState, writeListState } from "./messagerie-list-state"

const contextual = { renderList: () => null, renderConversation: () => null }

beforeEach(() => {
	state.mobile = false
	state.navigation = "volets"
	state.messagesPresentation = "workspace"
	state.personId = "person-a"
	__resetListStatesForTests()
})
afterEach(() => {
	cleanup()
	__resetListStatesForTests()
})

describe("Messages dans la coque — l'aiguillage sous « workspace »", () => {
	it.each([true, false])("sert la page en vues sous la navigation par volets, sans passerelle vers la carte, mobile=%s", (mobile) => {
		state.mobile = mobile
		render(<MessagesRoute kind="chat" id="thread-a" />)
		const page = screen.getByTestId("workspace-page")
		expect(page.getAttribute("data-mobile")).toBe(String(mobile))
		expect(page.getAttribute("data-conversation")).toBe("chat:thread-a")
		expect(screen.queryByTestId("legacy-desktop")).toBeNull()
		expect(screen.queryByTestId("legacy-conversation")).toBeNull()
	})

	it.each(["personne", "groupe"] as const)("sert le composeur %s dans la page, jamais la page historique", (compose) => {
		state.mobile = true
		render(<MessagesRoute compose={compose} />)
		expect(screen.getByTestId("workspace-page").getAttribute("data-compose")).toBe(compose)
		expect(screen.queryByTestId("legacy-compose")).toBeNull()
	})

	it("une mise en relation se rend dans la page, avec les conversations contextuelles de l'application", () => {
		render(<MessagesRoute kind="mise-en-relation" id="fil-1" contextual={contextual} />)
		const page = screen.getByTestId("workspace-page")
		expect(page.getAttribute("data-conversation")).not.toBe("")
		expect(page.getAttribute("data-contextual")).toBe("true")
	})

	it("garde l'ossature commune tant que la largeur n'est pas connue", () => {
		state.mobile = null
		render(<MessagesRoute />)
		expect(screen.queryByTestId("workspace-page")).toBeNull()
		expect(screen.getByText("messagesRoute.loading")).toBeTruthy()
	})

	it.each([undefined, "bricks"])("sans la déclaration (%s), le parcours historique des briques, à l'identique", (presentation) => {
		state.messagesPresentation = presentation
		for (const mobile of [true, false]) {
			state.mobile = mobile
			render(<MessagesRoute />)
			expect(screen.queryByTestId("workspace-page")).toBeNull()
			expect(screen.getByTestId(mobile ? "legacy-list" : "legacy-desktop")).toBeTruthy()
			cleanup()
		}
	})
})

describe("Messages dans la coque — la mémoire de la liste suit la session", () => {
	it("active la mémoire sous « workspace », la purge au changement de personne et à la sortie", () => {
		const scopeA = messagerieListScope("diaspora-ga", "person-a", "phone")
		const scopeB = messagerieListScope("diaspora-ga", "person-b", "phone")
		const mounted = render(<IcomListSessionBoundary />)
		writeListState(scopeA, { query: "ancienne recherche" })
		expect(readListState(scopeA).query).toBe("ancienne recherche")
		state.personId = "person-b"
		mounted.rerender(<IcomListSessionBoundary />)
		writeListState(scopeA, { query: "événement tardif" })
		expect(readListState(scopeA).query).toBe("")
		writeListState(scopeB, { query: "nouvelle recherche" })
		mounted.unmount()
		expect(readListState(scopeB).query).toBe("")
	})

	it("sans la déclaration ni les destinations, la mémoire reste inactive (comportement historique)", () => {
		state.messagesPresentation = undefined
		const scope = messagerieListScope("diaspora-ga", "person-a", "phone")
		render(<IcomListSessionBoundary />)
		writeListState(scope, { query: "jamais retenue" })
		expect(readListState(scope).query).toBe("")
	})
})

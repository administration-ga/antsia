// @vitest-environment jsdom
/**
 * IM-09 — les badges de confiance du correspondant, en signes : dans la ligne de
 * la liste des Messages et dans l'en-tête d'une conversation à deux, avec
 * l'emplacement que l'application remplit (le pays chez DIASPORA.GA).
 * Sans badge ni emplacement, l'en-tête est rendu à l'identique (antsia.ga).
 */
import type { Badge } from "@antsia/social-domain/badges"
import { cleanup, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { renderWithEngine, TEST_NETWORK_ID, TEST_PERSON_ID } from "../../tests/engine-wrapper"

vi.mock("./MessagerieGroupeInvitations", () => ({ MessagerieGroupeInvitations: () => null }))
vi.mock("./messagerie-styles", () => ({ MessagerieStyles: () => null }))
vi.mock("./IcomBrickHeader", () => ({ IcomBrickHeader: ({ actions }: { actions?: ReactNode }) => <div>{actions}</div> }))
vi.mock("../reseau-personnel/Avatar", () => ({ Avatar: () => null }))
vi.mock("./GroupeAvatar", () => ({ GroupeAvatar: () => null }))

import { ConversationHeader } from "./ConversationHeader"
import { CounterpartBadges, counterpartBadgeSigns } from "./CounterpartBadges"
import { MessagerieListView } from "./MessagerieListView"
import { __resetListStatesForTests, activateListSession, messagerieListScope } from "./messagerie-list-state"
import type { MessagerieGroupThread, MessagerieSource, MessagerieThread } from "./messagerie-source"

/** Le nom de la personne en face : une donnée du test, pas un texte d'interface. */
const NAME = "Awa NDONG"
/** Le rendu d'emplacement d'une application : une donnée du test. */
const SLOT_TEXT = "France"

afterEach(cleanup)

describe("counterpartBadgeSigns — ce qui se dit en signes", () => {
	it("« Communauté » seul ne distingue personne ; les autres, dans l'ordre du serveur, dédoublonnés", () => {
		expect(counterpartBadgeSigns(["community"])).toEqual([])
		expect(counterpartBadgeSigns(undefined)).toEqual([])
		expect(counterpartBadgeSigns(null)).toEqual([])
		expect(counterpartBadgeSigns(["verified", "public_agent", "verified"])).toEqual(["verified", "public_agent"])
		expect(counterpartBadgeSigns(["official"])).toEqual(["official"])
	})
})

describe("CounterpartBadges — un signe par badge, son nom lu", () => {
	it("rien à dire : rien de rendu", () => {
		const { container } = renderWithEngine(<CounterpartBadges badges={["community"]} />)
		expect(container.querySelector("[data-slot='counterpart-badges']")).toBeNull()
	})

	it("Vérifié, Officiel et Agent public : un signe chacun, nommé pour les lecteurs d'écran", () => {
		const { container } = renderWithEngine(<CounterpartBadges badges={["verified", "official", "public_agent"]} />)
		const signs = [...container.querySelectorAll<HTMLElement>(".msg-badge-sign")]
		expect(signs.map((sign) => sign.dataset.badge)).toEqual(["verified", "official", "public_agent"])
		expect(signs.map((sign) => sign.textContent)).toEqual(["Vérifié", "Officiel", "Agent public"])
		expect(signs.map((sign) => sign.getAttribute("title"))).toEqual(["Vérifié", "Officiel", "Agent public"])
		// La forme est décorative : l'icône n'est jamais annoncée seule.
		for (const sign of signs) expect(sign.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
	})
})

describe("ConversationHeader — le correspondant d'un fil à deux (IM-09)", () => {
	function header(props: { badges?: readonly Badge[] | null; slot?: ReactNode }) {
		return renderWithEngine(
			<ConversationHeader
				variant="page"
				kind="chat"
				title={NAME}
				counterpartHandle="awa"
				onBack={vi.fn()}
				onOpenProfile={vi.fn()}
				badges={props.badges}
				counterpartSlot={props.slot}
			/>,
		)
	}

	/** Les textes que le bouton d'identité annonce en description, dans l'ordre (`aria-describedby`). */
	function description(identity: HTMLElement): string[] {
		return (identity.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? "")
	}

	it("sans badge qui dise quelque chose ni emplacement : l'en-tête d'avant, à l'identique (antsia.ga)", () => {
		for (const badges of [undefined, null, [], ["community"]] as const) {
			const { container } = header({ badges })
			const identity = screen.getByRole("button", { name: /^Ouvrir le profil d.Awa NDONG$/ })
			expect(identity.hasAttribute("aria-describedby")).toBe(false)
			expect(container.querySelector(".msg-head-line")).toBeNull()
			expect(container.querySelector(".msg-head-title")?.textContent).toBe(NAME)
			cleanup()
		}
	})

	it("le badge suit le nom, en signe, et le bouton d'identité le dit en description sans changer de nom", () => {
		const { container } = header({ badges: ["verified", "public_agent"] })
		const identity = screen.getByRole("button", { name: /^Ouvrir le profil d.Awa NDONG$/ })
		expect(description(identity)).toEqual(["VérifiéAgent public"])
		expect(container.querySelector(".msg-head-line > .msg-head-badges [data-badge='verified']")).not.toBeNull()
		expect(container.querySelector(".msg-head-slot")).toBeNull()
		// Le titre nomme toujours le fil seul (`aria-labelledby` de la conversation).
		expect(container.querySelector(".msg-head-title")?.textContent).toBe(NAME)
	})

	it("l'emplacement de l'application suit les badges, décrit avec eux", () => {
		const { container } = header({ badges: ["verified"], slot: <span data-testid="slot">{SLOT_TEXT}</span> })
		const identity = screen.getByRole("button", { name: /^Ouvrir le profil d.Awa NDONG$/ })
		expect(description(identity)).toEqual(["Vérifié", SLOT_TEXT])
		// Le nom, puis les badges, puis l'emplacement : celui-ci cède sa largeur le premier.
		const line = container.querySelector(".msg-head-line")!
		expect([...line.children].map((child) => child.className)).toEqual(["msg-head-title", "msg-head-badges", "msg-head-slot"])
		expect(line.querySelector(".msg-head-slot")?.contains(screen.getByTestId("slot"))).toBe(true)
	})

	it("un emplacement seul, sans badge : rendu, décrit", () => {
		header({ badges: ["community"], slot: <span>{SLOT_TEXT}</span> })
		const identity = screen.getByRole("button", { name: /^Ouvrir le profil d.Awa NDONG$/ })
		expect(description(identity)).toEqual([SLOT_TEXT])
	})
})

describe("MessagerieListView — le badge dans la ligne du correspondant (IM-09)", () => {
	const nav = { openConversation: vi.fn(), openCompose: vi.fn(), openComposeGroupe: vi.fn(), back: vi.fn() }
	const scope = messagerieListScope(String(TEST_NETWORK_ID), String(TEST_PERSON_ID), "phone")

	function thread(id: string, name: string, badges: Badge[]): MessagerieThread {
		return {
			threadId: id, counterpart: { personId: `p-${id}`, handle: id, displayName: name, headline: null, avatarUrl: null, source: "published", badges },
			lastMessageAt: 1_700_000_000_000, lastMessageText: "Bonjour", lastMessageByMe: false, lastMessageKind: "text", lastMessageAttachmentCount: null,
			lastMessageId: null, lastMessageReadByCounterpart: null, lastMessageDeleted: false, unreadCount: 0, unreadCapped: false,
		} as unknown as MessagerieThread
	}

	function source(threads: MessagerieThread[]): MessagerieSource {
		const status = { isLoading: false, isError: false, error: null, isFetching: false, enabled: true, refetch: vi.fn() }
		return {
			espace: "personnel", supporteBrouillon: true, supporteGroupes: true,
			useMessageWrites: () => { throw new Error("La liste ne doit pas envoyer de message") },
			useThreads: () => ({ ...status, data: threads }),
			useThreadsPage: () => ({ ...status, data: threads, hasMore: false, isLoadingMore: false, loadMore: vi.fn() }),
			useThreadById: () => ({ data: undefined, isLoading: false, isError: false, enabled: false }),
			useGroupThreads: () => ({ ...status, data: [] as MessagerieGroupThread[] }),
			useUnreadTotals: () => ({ directs: { total: 0, capped: false }, groupes: { total: 0, capped: false }, total: { total: 0, capped: false }, isLoading: false, isError: false, refetch: vi.fn() }),
			useStartCall: () => ({ appeler: vi.fn(), isPending: false }),
		}
	}

	beforeEach(() => {
		__resetListStatesForTests()
		activateListSession(JSON.stringify([TEST_NETWORK_ID, TEST_PERSON_ID]))
	})
	afterEach(() => __resetListStatesForTests())

	it("le pays est rendu pour un profil publié, uniquement quand la projection le fournit", () => {
		const privateProfile = thread("prive", "Brice", [])
		const neutral = thread("neutre", "Marie", [])
		neutral.counterpart = { ...neutral.counterpart, source: "account", handle: null }
		const slot = vi.fn(({ handle }: { handle: string }) => handle === "visible" ? <span>Gabon</span> : null)
		renderWithEngine(<MessagerieListView variant="page" nav={nav} unread={0}
			source={source([thread("visible", NAME, ["verified"]), privateProfile, neutral])}
			destinationMode stateScope={scope} />, { ConversationCounterpartRenderer: slot })
		expect(screen.getByRole("button", { name: /Awa NDONG/ }).textContent).toContain("Gabon")
		expect(screen.getByRole("button", { name: /Brice/ }).textContent).not.toContain("Gabon")
		expect(slot.mock.calls.map(([props]) => props.handle)).not.toContain("neutre")
	})

	it("un correspondant vérifié porte son signe après le nom ; « Communauté » seul, aucun", () => {
		const { container } = renderWithEngine(<MessagerieListView variant="page" nav={nav} unread={0} source={source([thread("verifie", NAME, ["verified"]), thread("communaute", "Brice", ["community"])])} destinationMode stateScope={scope} />)
		const verified = screen.getByRole("button", { name: /Awa NDONG/ })
		expect(verified.querySelector(".msg-row-name [data-badge='verified']")?.textContent).toBe("Vérifié")
		expect(verified.textContent).toContain("Vérifié")
		const community = screen.getByRole("button", { name: /Brice/ })
		expect(community.querySelector("[data-slot='counterpart-badges']")).toBeNull()
		expect(container.querySelectorAll(".msg-badge-sign")).toHaveLength(1)
	})
})

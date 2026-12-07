const FATIGUED_FACTION_FLAG = 'fatiguedFaction';
const IS_DRAMATIC_FLAG = 'isDramatic';

let firsttime;

/**
 *
 */
export default class TorgCombat extends Combat {

  #currentDisposition = CONST.TOKEN_DISPOSITIONS.SECRET;

  /**
   * On deletion, remove all pooled cards from the hands of the stormknight actors in the combat.
   * @inheritDoc
   */
  async _preDelete(options, user) {
    const allowed = super._preDelete(options, user);
    if (allowed === false) return false;

    // listing of hands' actors in closing combat
    this.combatants.filter(combatant => combatant.actor?.type === 'stormknight')
      .forEach(combatant => {
        const hand = game.actors.get(combatant.actorId).getDefaultHand();
        // delete the flag that give the pooled condition in each card of each hand
        if (hand) hand.cards.forEach(async card => await card.update({ "system.pooled": false }))
      });

    this.#deleteActiveDefense();
    return true;
  }

  /**
   * On deletion of a Combat, return the current Drama Card to the deck,
   * and let all players play cards from their hands (i.e. cancel Confused).
   * @param options
   * @param userId
   */
  _onDelete(options, userId) {
    if (game.user.isActiveGM) {
      this.setCardsPlayable(true);
      const settings = game.settings.get('torgeternity', 'deckSetting');
      const dramaDiscard = game.cards.get(settings.dramaDiscard);
      const dramaActive = game.cards.get(settings.dramaActive);
      // Discard the current Drama Card
      if (dramaDiscard && dramaActive?.cards.size > 0) {
        dramaActive.cards.contents[0].pass(dramaDiscard, game.torgeternity.cardChatOptions);
      }
    }
    super._onDelete(options, userId);
  }

  /**
   * Ensure the correct drama card image is shown in the Combat Tracker.
   * @param changed
   * @param options
   * @param userId
   */
  _onUpdate(changed, options, userId) {
    if (game.user.isActiveGM && this.started) {
      const dramaActive = game.cards.get(game.settings.get('torgeternity', 'deckSetting')?.dramaActive);
      this.setFlag('torgeternity', 'activeCard', (dramaActive?.cards.size > 0) ? dramaActive.cards.contents[0].faces[0].img : '');
    }
    super._onUpdate(changed, options, userId);
  }

  /**
   * Addition of Combatants
   * 
   * When a new combatant is added to the combat, ensure that a Hero cannot play cards if the current
   * drama card is "confused"
   * @param {Combatant} combatant
   */
  async _onEnter(combatant) {
    await super._onEnter(combatant);

    if (this.started) {
      const whoFirst = await this.getFlag('torgeternity', 'combatFirstDisposition');
      combatant.update({ initiative: this.#getInitiative(combatant, whoFirst) });

      if (combatant.token?.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY && this.heroConflict === 'confused') {
        const hand = combatant.actor?.getDefaultHand();
        if (hand) hand.setFlag('torgeternity', 'disablePlayCards', true)
      }

      // Check if the turn marker should be immediately displayed
      combatant.token?.object?.renderFlags.set({ refreshTurnMarker: true })
    }
  }

  /**
   * When a combatant is removed from the combat, ensure that they can play cards from their hand
   * @param {Combatant} combatant 
   */
  async _onExit(combatant) {
    // Cancel "cannot play cards"
    if (combatant.token?.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY && this.heroConflict === 'confused') {
      const hand = combatant.actor?.getDefaultHand();
      if (hand) hand.setFlag('torgeternity', 'disablePlayCards', false)
    }
    combatant.token?.object?.renderFlags.set({ refreshTurnMarker: true })
    return super._onExit(combatant);
  }

  get currentDrama() {
    if (!this.started) return null;
    const dramaActive = game.cards.get(game.settings.get('torgeternity', 'deckSetting').dramaActive);
    return dramaActive.cards.size ? dramaActive.cards.contents[0] : null;
  }

  async setIsDramatic(value) {
    const result = await this.setFlag('torgeternity', IS_DRAMATIC_FLAG, value)
    if (!result) return;  // unchanged

    // Update combat effects
    const card = this.currentDrama;
    if (card) return this.#setDramaEffects(card);
  }

  get isDramatic() {
    return this.getFlag('torgeternity', IS_DRAMATIC_FLAG) ?? false;
  }

  get approvedActions() {
    return this.currentDrama?.system.approvedActions?.split(' ') ?? [];
  }

  get heroConflict() {
    const card = this.currentDrama;
    if (!card) return 'none';
    return this.isDramatic ? card.system.heroesConditionsDramatic : card.system.heroesConditionsStandard;
  }

  get villainConflict() {
    const card = this.currentDrama;
    if (!card) return 'none';
    return this.isDramatic ? card.system.villainsConditionsDramatic : card.system.villainsConditionsStandard;
  }

  get areHeroesFirst() {
    const card = this.currentDrama;
    if (!card) return false;
    return this.isDramatic ? card.system.heroesFirstDramatic : card.system.heroesFirstStandard;
  }

  /**
   * 
   */
  async resetDramaDeck() {
    const dramaDeck = game.cards.get(game.settings.get('torgeternity', 'deckSetting').dramaDeck);
    if (!dramaDeck) return;
    await dramaDeck.recall();
    await dramaDeck.shuffle();
    // Mark no active drama card
    await this.setFlag('torgeternity', 'activeCard', '');
    await this.setCardsPlayable(true);
  }

  /**
   * 
   * @param {String} groupName 
   */
  async createGroup(groupName) {
    return foundry.documents.CombatantGroup.implementation.create({ name: groupName }, { parent: this });
  }

  /**
   * 
   * @param {TorgCombatantGroup} group 
   */
  async deleteGroup(group) {
    return group.delete();
  }

  /**
   * Extra work when a drama card is drawn
   */

  async drawDramaCard() {
    const settings = game.settings.get('torgeternity', 'deckSetting');
    const dramaDeck = game.cards.get(settings.dramaDeck);
    const dramaDiscard = game.cards.get(settings.dramaDiscard);
    const dramaActive = game.cards.get(settings.dramaActive);

    // Discard the current Drama Card
    if (dramaDiscard && dramaActive?.cards.size > 0)
      await dramaActive.cards.contents[0].pass(dramaDiscard, game.torgeternity.cardChatOptions);

    if (!dramaDeck?.availableCards.length) {
      ui.notifications.info(_loc('torgeternity.notifications.dramaDeckEmpty'));
      return;
    }

    const [card] = await dramaActive.draw(dramaDeck, 1, game.torgeternity.cardChatOptions);
    return this.#setDramaEffects(card);
  }

  /**
   * Set the effects of the current drama card
   */
  async #setDramaEffects(card) {
    await this.setFlag('torgeternity', 'activeCard', card ? card.faces[0].img : '');

    // Sort combatants based on which faction is first
    const whoFirst = (this.isDramatic ? card.system.heroesFirstDramatic : card.system.heroesFirstStandard) ? CONST.TOKEN_DISPOSITIONS.FRIENDLY : CONST.TOKEN_DISPOSITIONS.HOSTILE;
    await this.setFlag('torgeternity', 'combatFirstDisposition', whoFirst);

    const updates = [];
    for (const combatant of this.turns) {
      updates.push({ _id: combatant.id, initiative: this.#getInitiative(combatant, whoFirst) });
    }
    if (updates.length) {
      await this.updateEmbeddedDocuments("Combatant", updates, { turnEvents: false });
      this.setupTurns();
    }
    for (const combatant of this.turns)
      combatant.token?.object?.renderFlags.set({ refreshTurnMarker: true });
  }

  #getInitiative(combatant, whoFirst) {
    return (!combatant.token || combatant.token.disposition === CONST.TOKEN_DISPOSITIONS.NEUTRAL) ? 1 : (combatant.token.disposition === whoFirst) ? 3 : 2;
  }

  get conflictLineText() {
    const card = this.currentDrama;
    if (!card) return "No Drama Card Active";

    const lookup = (a) => _loc(CONFIG.torgeternity.dramaConflicts[a]);
    const H = _loc('torgeternity.dramaCard.heroesConflict');
    const V = _loc('torgeternity.dramaCard.villainsConflict');
    if (this.isDramatic) {
      if (card.system.heroesFirstDramatic)
        return `${_loc('torgeternity.dramaCard.dramatic')}: ${H} ${lookup(card.system.heroesConditionsDramatic)}   ${V} ${lookup(card.system.villainsConditionsDramatic)}`
      else
        return `${_loc('torgeternity.dramaCard.dramatic')}: ${V} ${lookup(card.system.villainsConditionsDramatic)}   ${H} ${lookup(card.system.heroesConditionsDramatic)}`
    } else {
      if (card.system.heroesFirstStandard)
        return `${_loc('torgeternity.dramaCard.standard')}: ${H} ${lookup(card.system.heroesConditionsStandard)}   ${V} ${lookup(card.system.villainsConditionsStandard)}`
      else
        return `${_loc('torgeternity.dramaCard.standard')}: ${V} ${lookup(card.system.villainsConditionsStandard)}   ${H} ${lookup(card.system.heroesConditionsStandard)}`
    }
  }

  get approvedActionsText() {
    const card = this.currentDrama;
    if (!card) return "No Drama Card Active";
    return this.approvedActions.map(one => _loc(CONFIG.torgeternity.dramaActions[one])).join('/');
  }

  get dsrText() {
    const dsr = this.currentDrama?.system.dsrLine;
    if (!dsr) return "No Drama Card Active";
    const first = dsr.at(0);
    return (first === first.toUpperCase()) ? dsr.split('').join(' ') : _loc(CONFIG.torgeternity.dramaActions[dsr]);
  }

  get dramaRule() {
    return this.currentDrama?.system.rule;
  }

  /**
   * 
   */
  async startCombat() {
    // Don't allow a second combat to be started
    if (game.combats.find(c => c.started)) {
      // See if the GM wants to cancel the other combats.
      const stopOther = await foundry.applications.api.DialogV2.confirm({
        content: _loc('torgeternity.combat.deleteStarted'),
        rejectClose: false,
        modal: true
      });
      if (stopOther)
        for (const combat of game.combats.filter(c => c.started))
          return combat.delete();
      else
        return ui.notifications.warn('torgeternity.combat.cantStart', { localize: true })
    }

    // Active GM draws the next available drama card
    if (game.user.isActiveGM) await this.drawDramaCard();
    return super.startCombat();
  }
  /**
   *
   */
  async nextRound() {
    if (!game.user.isActiveGM) return super.nextRound();

    await this.drawDramaCard();

    // deactivate active defense when the combat round is progressed. End of combat is in the hook above, 'deleteCombat'
    //await this.#deleteActiveDefense();

    // Perform end-of-faction's turn processing
    return this.nextRoundKeep();
  }

  /**
   *
   */
  async nextRoundKeep() {
    await this.updateEmbeddedDocuments('Combatant',
      this.combatants.map((combatant) => ({
        _id: combatant.id,
        'system.turnTaken': false,
        'system.multiAction': null
      })),
      { updateAll: true });
    this.setCardsPlayable(true);
    this.unsetFlag('torgeternity', FATIGUED_FACTION_FLAG);
    if (this.dsr)
      this.dsrRemainingRounds = this.dsrRemainingRounds - 1;

    return super.nextRound();
  }

  /**
   * Remove the ActiveDefense AE from all combatants.
   */
  async #deleteActiveDefense() {
    return Promise.all(this.combatants.map(combatant => combatant.actor?.activeDefense?.delete()));
  }


  /*
   * DRAMA DECK HANDLING
   */
  getCombatantFaction(combatant) {
    return (combatant.token?.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY) ? 'heroes' : 'villains';
  }
  getFactionActors(faction) {
    const disposition = (faction === 'heroes') ? CONST.TOKEN_DISPOSITIONS.FRIENDLY : CONST.TOKEN_DISPOSITIONS.HOSTILE;
    return this.turns.filter(combatant => combatant.token?.disposition === disposition && combatant.actor).map(combatant => combatant.actor);
  }
  setCardsPlayable(value) {
    for (const actor of this.getFactionActors('heroes')) {
      const hand = actor.getDefaultHand();
      // use 'disablePlayCards' so that when the flag is undefined, cards can be played
      if (hand) hand.setFlag('torgeternity', 'disablePlayCards', !value)
    }
  }

  async #sendDramaChat(action, faction) {
    return ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ alias: game.user.name }),
      content: _loc(`torgeternity.drama.${action}Desc`,
        { faction: _loc(`torgeternity.combat.${faction}`) })
    });
  }

  async dramaFlurry(faction) {
    // extra turn
    console.log('Drama Flurry', faction)
    // Reset the "turnTaken" for all members of this faction (keep the same TURN number in the combat tracker).
    await this.updateEmbeddedDocuments('Combatant',
      this.combatants.filter(combatant => this.getCombatantFaction(combatant) === faction)
        .map((combatant) => ({
          _id: combatant.id,
          'system.turnTaken': false,
          'system.multiAction': null
        })),
      { updateAll: true });
    this.setCardsPlayable(true);
    this.unsetFlag('torgeternity', FATIGUED_FACTION_FLAG);

    return this.#sendDramaChat('flurry', faction);
  }

  async dramaInspiration(faction) {
    console.log('Drama Inspiration', faction)
    await this.#sendDramaChat('inspiration', faction);

    // immediately recover 2 shock (see macros.js:reviveShock)
    let chatOutput = `<h2>${_loc('torgeternity.macros.reviveMacroChatHeadline')}</h2>
      <p>${_loc('torgeternity.macros.reviveMacroFirst')}<p><ul>`;

    for (const actor of this.getFactionActors(faction)) {
      const shock = actor.system.shock?.value;
      if (!shock || !actor.system?.other?.inspiration) continue;
      const reviveAmount = Math.min(shock, actor.system.other.inspiration);
      await actor.update({ 'system.shock.value': shock - reviveAmount });
      chatOutput += `<li>${actor.name} ${_loc('torgeternity.macros.reviveMacroCharPartyRevived')}${reviveAmount}`;
      if (actor.hasStatusEffect('unconscious')) {
        await actor.toggleStatusEffect('unconscious', { active: false });
        chatOutput += `<br>${_loc('torgeternity.macros.reviveMacroCharDeKOed')} ${actor.name}`;
      }
      chatOutput += '</ul>';
    }
    return ChatMessage.implementation.create({ content: chatOutput });
  }

  async dramaUp(faction) {
    // UP on first roll for each actor
    console.log('Drama Up', faction)
    return this.#sendDramaChat('up', faction);
  }

  async dramaConfused(faction) {
    // unable to play Cards from their pool
    console.log('Drama Confused', faction)
    this.setCardsPlayable(false);
    return this.#sendDramaChat('confused', faction);
  }

  async dramaFatigued(faction) {
    // At the end of an Actor's turn, they take 2 points of shock
    console.log('Drama Fatigued', faction)
    this.setFlag('torgeternity', FATIGUED_FACTION_FLAG, faction);
    return this.#sendDramaChat('fatigued', faction);
  }

  async dramaSetback(faction) {
    // GM decides a likely setback
    console.log('Drama Setback', faction)
    return this.#sendDramaChat('setback', faction);
  }

  async dramaStymied(faction) {
    // All Actors become Stymied until the end of their next turn
    console.log('Drama Stymied', faction)
    await this.#sendDramaChat('stymied', faction);
    for (const actor of this.getFactionActors(faction))
      actor.increaseStymied(faction);
  }

  async dramaSurge(faction) {
    // All Actors must check for Contradictions (TCR 178)
    console.log('Drama Surge', faction)
    await this.#sendDramaChat('surge', faction);

    const scene = this.scene ?? game.scenes.active;

    let chatOutput = `<h2>${_loc('torgeternity.drama.surge')}!</h2><ul>`;
    for (const actor of this.getFactionActors(faction)) {
      // Any character who is not from that reality,
      // or has something foreign to that reality on their person.
      const highestContradiction = Math.max(
        scene.hasCosm(actor.system.other.cosm) ? 0 : 1,
        ...actor.items.map(item => Number(item.contradictionCase)));

      chatOutput += `<li class="contradiction-roll"><strong>${actor.name}:</strong> `
      if (actor.isDisconnected) {
        chatOutput += ` ${_loc('torgeternity.chatText.contradiction.alreadyDisconnected')}`;
      } else if (!highestContradiction) {
        // axioms of cosm === axioms of actor
        chatOutput += ` ${_loc('torgeternity.chatText.contradiction.noContradiction')}`;
      } else {
        chatOutput += ` ${_loc('torgeternity.chatText.contradiction.possibleContradiction')} `;
        chatOutput += foundry.applications.ux.TextEditor.createAnchor({
          dataset: {
            limit: highestContradiction,
            uuid: actor.uuid,
            tooltip: _loc('torgeternity.chatText.contradiction.checkTooltip', { name: actor.name })
          },
          name: (highestContradiction > 1) ? `{1-${highestContradiction}}` : '{1}',
          classes: ['torg-inline-contradiction'],
          icon: "fa-solid fa-dice-d20"
        }).outerHTML;
      }

      chatOutput += '</li>';
    }

    chatOutput += `</ul>`;
    return ChatMessage.implementation.create({ content: chatOutput });
  }

  /**
   * General end-of-character turn processing
   */
  dramaEndOfTurn(combatant) {
    const actor = combatant.actor;
    if (!actor) return;
    if (this.getFlag('torgeternity', FATIGUED_FACTION_FLAG) === this.getCombatantFaction(combatant) &&
      !actor.defenseTraits.includes('ignoreShock')) {

      let chatOutput = `<h2>${_loc(
        'torgeternity.sheetLabels.fatigue'
      )}!</h2><p>${_loc('torgeternity.macros.fatigueMacroDealtDamage')}</p><ul>`;

      if (actor.hasStatusEffect('unconscious')) {
        chatOutput += `<li>${actor.name} ${_loc('torgeternity.macros.fatigueMacroCharAlreadyKO')}</li>`;
      }

      const shockIncrease = actor.system.fatigue;
      const applyResult = actor.applyDamages(/*shock*/ shockIncrease, /*wounds*/ 0);

      chatOutput += `<li>${actor.name}: ${shockIncrease} ${_loc('torgeternity.sheetLabels.shock')}`;
      if (applyResult.shockExceeded) {
        chatOutput += `<br><strong>${actor.name}${_loc('torgeternity.macros.fatigueMacroCharKO')}</strong>`;
      }
      chatOutput += '</li>';

      chatOutput += '</ul>';
      return ChatMessage.implementation.create({ content: chatOutput });
    }
  }
  /**
   * Restore the previous Drama Card
   */
  async restorePreviousDrama() {
    if (!game.user.isGM) return;

    const settings = game.settings.get('torgeternity', 'deckSetting');
    const dramaDeck = game.cards.get(settings.dramaDeck);
    const dramaDiscard = game.cards.get(settings.dramaDiscard);
    const dramaActive = game.cards.get(settings.dramaActive);
    if (!dramaDeck || !dramaDiscard || !dramaActive) return;

    const currActiveCard = Array.from(dramaActive.cards).pop();
    const prevActiveCard = Array.from(dramaDiscard.cards).pop();
    // Ignore game.torgeternity.cardChatOptions, since no explicit chat message sent here
    await currActiveCard.pass(dramaDeck);
    await prevActiveCard.pass(dramaActive);

    // Cancel effects from previous card (if any)
    return this.#setDramaEffects(prevActiveCard);
  }

  // Sort by initiative, and then by name.
  _sortCombatants(a, b) {
    const ia = (a.group && Number.isNumeric(a.group.initiative)) ? a.group.initiative : Number.isNumeric(a.initiative) ? a.initiative : -Infinity;
    const ib = (b.group && Number.isNumeric(b.group.initiative)) ? b.group.initiative : Number.isNumeric(b.initiative) ? b.initiative : -Infinity;
    if (ia === ib)
      return (a.name < b.name) ? -1 : 1;
    else
      return (ib - ia) || (a.id > b.id ? 1 : -1);
  }

  updateCurrentDisposition() {
    // Find first combatant whose turn has NOT been taken (after sorting).
    const old = this.#currentDisposition;
    const firstNotTaken = this.turns?.find(combatant => !combatant.turnTaken && !combatant.isWaiting);
    this.#currentDisposition = firstNotTaken?.token?.disposition ?? CONST.TOKEN_DISPOSITIONS.SECRET;

    // Combat.updateTurnMarkers won't add new ones!
    if (this.#currentDisposition !== old)
      for (const combatant of this.turns)
        if (combatant.token?.rendered)
          combatant.token?.object?.renderFlags.set({ refreshTurnMarker: true });
  }

  get currentDisposition() {
    return this.#currentDisposition;
  }

  static async _onClickContradiction(event) {
    const target = event.target.closest('a.torg-inline-contradiction');
    const limit = target.dataset.limit;
    const actor = fromUuidSync(target.dataset.uuid);
    // Silently ignore clicks if user is not the owner.
    if (!actor.isOwner) return;

    // Special case of the actor NOW being disconnected
    if (actor.isDisconnected) {
      return ChatMessage.implementation.create({
        speaker: ChatMessage.implementation.getSpeaker({ actor }),
        content: `<p class="contradiction-roll">${actor.name} ${_loc('torgeternity.chatText.contradiction.alreadyDisconnected')}</p>`
      })
    }

    // Perform the roll (a single d20 roll, no exploding)
    const rollData = actor ? actor.getRollData() : {};
    const roll = await foundry.dice.Roll.create(`d20cs>${limit}`, rollData).evaluate();
    console.log(roll);
    const success = roll.result === '1';

    let result;
    if (!success) {
      if (game.settings.get('torgeternity', 'autoDisconnect'))
        await actor.toggleStatusEffect('disconnected', { active: true });
      result = _loc('torgeternity.chatText.contradiction.hasDisconnected');
    } else {
      result = _loc('torgeternity.chatText.contradiction.notDisconnected');
    }
    const dieNum = roll.dice[0].values[0];
    const content = `<h2>${_loc('torgeternity.chatText.contradiction.contradictionCheck')}</h2>
      <p class="contradiction-roll ${success ? '' : 'disconnection'}">${actor.name} ${result}</p>
      <div class="dice-roll-torg">
          <div class="dice-result">
            <div class="dice-tooltip expanded" style="display: block;">
              <section class="tooltip-part">
                <div class="dice">
      <ol class="dice-rolls">
      <li class="roll die d20" 
      ${game.settings.get('torgeternity', 'useRenderedTorgDice') ? 'style="background-image: url(systems/torgeternity/images/Torgd20.svg);";' : ''}>${dieNum}</li>
      </ol>
                </div>
              </section>
            </div>
          </div>
        </div> 
      </div> `;

    return ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor }),
      rolls: roll,
      content
    })
  }

  get dsr() {
    return this.getFlag('torgeternity', 'dsr');
  }

  async selectDsr(page) {
    if (!page) {
      // Prompt for the user to pick a Journal Entry Page DSR
      const options = [];
      for (const journal of game.journal) {
        for (const page of journal.pages) {
          if (page.type === 'dsr') options.push({ label: page.name, value: page.uuid });
        }
      }
      if (!options.length)
        return ui.notifications.info(_loc('torgeternity.sheetLabels.dsr.noDSR'));

      page = (await foundry.applications.api.DialogV2.input({
        window: { title: 'torgeternity.sheetLabels.dsr.selectDsr' },
        content: foundry.applications.fields.createSelectInput({
          name: 'dsr',
          options
        }).outerHTML,
      }))?.dsr;
    }
    if (page)
      return this.update({
        'flags.torgeternity.dsr': page,
        'flags.torgeternity.dsrRemainingRounds': fromUuidSync(page, { strict: false })?.system.numberRounds ?? 0
      });
  }

  async clearDsr() {
    const dsr = fromUuidSync(this.dsr, { strict: false });
    //Maybe the UUID is no longer valid
    if (!dsr) return this.unsetFlag('torgeternity', 'dsr');
    const proceed = await foundry.applications.api.DialogV2.confirm({
      window: { title: 'torgeternity.sheetLabels.dsr.removeDsr' },
      content: _loc('torgeternity.sheetLabels.dsr.confirmRemove', { name: dsr.name }),
      rejectClose: false,
      modal: true
    });
    if (proceed)
      return this.unsetFlag('torgeternity', 'dsr');
  }

  set dsrRemainingRounds(value) {
    // Ensure we only store a valid number
    value = Number.fromString(value);
    if (Number.isNaN(value)) return;
    this.setFlag('torgeternity', 'dsrRemainingRounds', value);
  }
  get dsrRemainingRounds() {
    return this.getFlag('torgeternity', 'dsrRemainingRounds') ?? 0;
  }
}


Hooks.once('setup', async function () {
  document.body.addEventListener('click', event => {
    if (event.target?.closest("a.torg-inline-contradiction"))
      TorgCombat._onClickContradiction(event);
  })
})
import { renderSkillChat } from './torgchecks.js';
import TorgeternityActor from './documents/actor/torgeternityActor.js';
import { applyNumericEffects, applyNumericChange } from './torgchecks.js';
import { MissileWeaponItemData } from './data/item/missileweapon.js';
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api

function toCamelCase(from) {
  return from.at(0).toLowerCase() + from.slice(1)
}

// Default values for all the fields in the dialog template
const DEFAULT_TEST = {
  // difficulty-selector
  DNDescriptor: "standard",    // number or string
  DNfixed: '',
  // bonus-selector
  bonus: null,      // null or number
  rollTotal: 0,   // 0 = force a manual dice roll
  // favored
  isFav: false,
  disfavored: false,
  skillName: '',
  customSkill: false,
  targetSelf: false,
  // movement-penalty
  movementModifier: 0,
  // multi-action
  multiModifier: 0,
  // multi-target
  targetsModifier: 0,
  // attack-options
  calledShotModifier: 0,
  concentratingModifier: 0,
  vitalAreaDamageModifier: false,
  burstModifier: 0,
  allOutFlag: false,
  aimedFlag: false,
  blindFireFlag: false,
  trademark: false,
  additionalDamage: null,   // Number or null
  bdDamageSum: 0,
  addBDs: 0,  // 0-5
  // modifiers
  concealmentModifier: 0,
  other1Description: "",
  other1Modifier: 0,
  other2Description: "",
  other2Modifier: 0,
  other3Description: "",
  other3Modifier: 0,
  // fixed-modifiers
  stymiedModifier: 0,
  darknessModifier: 0,
  waitingModifier: 0,
  vulnerableModifier: 0,
  woundModifier: 0,
  sizeModifier: 0,
  speedModifier: 0,
  rangeModifier: 0,
  maneuverModifier: 0,
  coverModifier: 0,
  // sheet flags
  attackOptions: false,
  isAttack: false,
  applySize: false,
  chatNote: '',
  combinedAction: {
    participants: null,
    torgBonus: 0,
    forDamage: false
  }
}

export class TestDialog extends HandlebarsApplicationMixin(ApplicationV2) {
  testMessage;

  static DEFAULT_OPTIONS = {
    tag: 'form',
    classes: ['torgeternity', 'application', 'test-dialog', 'themed', 'theme-dark'],
    window: {
      resizable: false,
      contentClasses: ['standard-form'],
    },
    form: {
      handler: TestDialog.#onRoll,
      submitOnChange: false,
      closeOnSubmit: true,
    }
  }

  static PARTS = {
    create: { template: 'systems/torgeternity/templates/test-dialog.hbs' },
    update: { template: 'systems/torgeternity/templates/test-update.hbs' },
    footer: { template: "templates/generic/form-footer.hbs" },
  }

  get title() {
    let label = TestDialogLabel(this.test, false);
    // if (this.itemId) label = fromUuidSync(this.actor)?.items.get(this.itemId)?.name;
    return label ?? 'Skill Test';
  }
  /**
   *
   * @param {TestData} test the test object
   * @param {object} options Foundry base options for the Application
   * @returns {Promise<ChatMessageTorg|undefined>} The ChatMessage of the Roll
   */
  static wait(test, options) {
    return new Promise(resolve => new TestDialog(test, { ...options, callback: resolve }));
  }

  /**
   *
   * @param {TestData} test The test object
   * @param {Function} resolve ChatMessage of the Roll
   * @param {object} options Foundry base options for the Application
   */
  constructor(test, options = {}) {
    super(options);
    if (CONFIG.debug.torgtest) console.debug('TestDialog.create', test);

    for (const key of Object.keys(test)) {
      if (!(test[key] instanceof String)) continue;
      const num = Number(test[key]);
      if (isNaN(num)) continue;
      console.error(`TestDialog passed a number as a String! (${key} = ${test[key]})`)
      test[key] = num;
    }

    this.mode = test.mode ?? 'create';
    this.test = foundry.utils.mergeObject(DEFAULT_TEST, test, { inplace: false });

    if (this.test.actor instanceof TorgeternityActor) {
      const actor = this.test.actor;
      this.test.actor = actor.uuid;
      this.test.actorPic ??= actor.img;
      this.test.actorName ??= actor.name;
      this.test.actorType ??= actor.type;

      const item = this.test.itemId && actor.items.get(this.test.itemId);
      if (item) {
        this.test.trademark = item.system.traits.has('trademark');
        this.test.requiresConcentration = item.system.requiresConcentration;
      }

      this.test.attackTraits = item ? Array.from(item.system.traits) : [];
      if (item?.system?.loadedAmmo) {
        const ammo = actor.items.get(item?.system.loadedAmmo);
        if (ammo) this.test.attackTraits.push(...Array.from(ammo.system.traits));
      }
      this.test.attackTraits.push(...Array.from(actor.statuses), ...Array.from(actor.system.extraTraits));
      if (item) this.test.attackTraits.push(item.type);

      const combatant = game.combat?.getCombatantsByActor(actor)?.shift();
      if (combatant) {
        const bonus = combatant.system?.multiAction?.diceBonus;
        if (Number.isInteger(bonus)) {
          this.test.bonus = bonus;
          this.test.multiModifier = combatant.system.multiAction?.multiModifier ?? 0;
        }
      }

      // Actor has some overrides for this particular test (e.g. soak.isFav)
      const overrides = actor.system?.testOverride?.[this.test.testType];
      if (overrides)
        foundry.utils.mergeObject(this.test, overrides, { overwrite: true, inplace: true });
    }

    // Set skill's attribute, if not specified explicitly
    if (this.test.actorType !== 'vehicle' && !foundry.utils.hasProperty(this.test, 'attribute')) {
      const actor = fromUuidSync(this.test.actor);
      if (actor?.system.attributes[this.test.skillName]) {
        this.test.attribute = this.test.skillName;
      } else {
        // maybe a custom skill
        this.test.attribute = actor?.getSkillData(this.test.skillName)?.baseAttribute ?? '';
      }
    }

    // Ensure all relevant fields are Number
    for (const key of Object.keys(DEFAULT_TEST))
      if (typeof DEFAULT_TEST[key] === 'number' && typeof this.test[key] !== 'number')
        this.test[key] = Number(this.test[key]);

    // Immediately display the dialog
    this.render({ force: true, ...options });
  }

  /**
   * @inheritDoc 
   */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);

    // various choice lists
    context.choices = CONFIG.torgeternity.choices;
    context.test = this.test;
    context.config = CONFIG.torgeternity;

    if (this.mode === 'update') {
      context.buttons = [{ type: 'submit', icon: 'fas fa-redo', label: 'torgeternity.sheetLabels.update' }]
      return context;
    }

    // Set Modifiers from Actor Wounds and Status Effects
    const myActor = fromUuidSync(this.test.actor)
    context.test.hasModifiers = false;

    // The wound penalties are never more than -3, regardless on how many wounds a token can suffer / have. CrB p. 117
    context.test.woundModifier = -Math.min(myActor.system.wounds.value ?? 0, 3);

    context.test.stymiedModifier = myActor.system.statusModifiers.stymied;
    context.test.waitingModifier = myActor.system.statusModifiers.waiting;
    context.test.targetDarknessModifier = myActor.system.targetModifiers.darkness;
    context.test.targetRangeModifier = myActor.system.targetModifiers.range;

    // Concentrating modifier applies in Concentration Checks and specific skills
    if (context.test.isConcentrationCheck ||
      CONFIG.torgeternity.concentrationSkills.includes(context.test.skillName)) {
      context.test.concentratingModifier = myActor.system.statusModifiers.concentrating;
    }
    const testItem = this.test.itemId && myActor.items.get(this.test.itemId);
    context.test.requiresConcentration = testItem?.requiresConcentration;

    // Set Modifiers for Vehicles
    if (this.test.testType === 'chase') {
      if (this.test.vehicleSpeed < 11) {
        context.test.speedModifier = 0;
      } else if (this.test.vehicleSpeed < 15) {
        context.test.speedModifier = 2;
      } else if (this.test.vehicleSpeed < 17) {
        context.test.speedModifier = 4;
      } else {
        context.test.speedModifier = 6;
      }
      // maneuverModifier already set in TorgeternityActorSheet
    } else if (this.test.testType === 'stunt' || this.test.testType === 'vehicleBase') {
      // Do Nothing - this leaves maneuverModifier in place
    } else {
      context.test.speedModifier = 0;
      context.test.maneuverModifier = 0;
    }

    //
    // ***Set Target Data***
    // Transfer data here because passing the entire target to a chat message tends to degrade the data
    //
    const targets = (this.options.useTargets && game.user.targets.size) ? Array.from(game.user.targets) : context.test.targetSelf ? myActor.getActiveTokens() : [];
    context.test.targetPresent = !!targets.length;
    const MULTITARGET = [0, 0, -2, -4, -6, -8, -10];
    context.test.targetsModifier ||= MULTITARGET[testItem?.hasBlastTrait ? 1 : targets.length] ?? 0;
    context.test.combinedAction.participants ??= game.canvas?.tokens?.controlled?.length || 1;

    context.test.rangeModifier = 0;
    if (context.test.targetPresent && context.test.testType !== 'soak') {
      context.test.targets = targets.map(token => oneTestTarget(token, this.test.applySize, this.test.attackTraits, myActor.defenseTraits, context.test.skillName, myActor.getActiveTokens()?.[0], testItem));
      context.test.sizeModifier = Math.max(...context.test.targets.map(target => target.sizeModifier));
      context.test.vulnerableModifier = Math.max(...context.test.targets.map(target => target.vulnerableModifier));
      context.test.darknessModifier = Math.min(0, Math.min(...context.test.targets.map(target => target.darknessModifier)) + context.test.targetDarknessModifier);
      context.test.rangeModifier = Math.min(...context.test.targets.map(target => target.rangeModifier));
      // "Quick" trait can only be determined AFTER the targets are (very) stymied
      if (context.test.attackTraits.includes('quick') &&
        !targets.find(target => !target.actor.statuses.has('stymied') && !target.actor.statuses.has('veryStymied'))) {
        context.test.isFav = true;
      }
    } else {
      context.test.targets = dummyTestTargets();
      context.test.sizeModifier = 0;
      context.test.vulnerableModifier = 0;
      context.test.darknessModifier = 0;
    }
    // Do not show range penalty for multi-target.
    context.showRangePenalty = (!testItem || testItem.system instanceof MissileWeaponItemData) && targets.length < 2;

    // Maybe there is an explicit amount of damage
    for (const target of context.test.targets)
      target.damage = this.test.damage ?? 0;

    // Check actor to see if they want to modify any of the modifiers.
    // TODO - we need to check others fields too, at this point?  (so 'test.damage' shouldn't get set here)
    let changes = [];
    const specificPrefix = `test.${context.test.testType}.`;
    for (const effect of myActor.allApplicableEffects())
      if (effect.active || (!effect.disabled && !effect.isTransferable && effect.system.activeIfTrait.has(context.test.skillName)))
        for (const change of effect.system.changes)
          if (change.key.startsWith('test.')) {
            const key = change.key.slice(5);
            if (change.key.endsWith('Modifier') && foundry.utils.hasProperty(context.test, key)) {
              // test.<name>Modifier
              changes.push({ ...change, key });
            } else if (change.key.startsWith(specificPrefix)) {
              const key = change.key.slice(specificPrefix.length);
              if (foundry.utils.hasProperty(context.test, key)) {
                // e.g. `test.defeat.woundModifier`
                changes.push({ ...change, key });
              }
            }
          }
    if (changes.length) {
      changes.sort((a, b) => (a.priority ?? (a.mode * 10)) - (b.priority ?? (b.mode * 10)));
      changes.forEach(change => { context.test[change.key] = applyNumericChange(context.test[change.key], change) });

      // Validate range of modifiers
      const maxZero = ['woundModifier', 'stymiedModifier', 'darknessModifier', 'waitingModifier', 'targetsModifier', 'concentratingModifier',
        'movementModifier', 'multiModifier', 'targetsModifier', 'vulnerableModifier'];
      const minZero = ['burstModifier'];
      for (const key of maxZero) if (context.test[key] > 0) context.test[key] = 0;
      for (const key of minZero) if (context.test[key] < 0) context.test[key] = 0;
    }

    context.test.hasModifiers =
      (context.test?.woundModifier ||
        context.test?.stymiedModifier ||
        context.test?.darknessModifier ||
        context.test?.waitingModifier ||
        context.test?.concentratingModifier ||
        context.test?.sizeModifier ||
        context.test?.vulnerableModifier ||
        context.test?.speedModifier ||
        context.test?.maneuverModifier)
        ? true : false;

    context.buttons = [{ type: 'submit', icon: 'fas fa-dice-d20', label: 'torgeternity.sheetLabels.roll' }]
    return context;
  }

  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    switch (this.mode) {
      case 'create': options.parts = ['create', 'footer']; break;
      case 'update': options.parts = ['update', 'footer']; break;
    }
  }

  /**
   * @inheritDoc 
   */
  _onChangeForm(config, event) {
    super._onChangeForm(config, event);
    if (event.target.name === 'DNDescriptor') {
      const elem = this.form.querySelector('input#DNfixed');
      if (elem) elem.style.display = (event.target.value === 'fixedNumber') ? 'block' : 'none';
    }
  }

  /**
   *
   * @param event
   * @param html
   */
  static async #onRoll(event, form, formData) {
    if (Hooks.call('torgTestDialogRolled', this, event, form, formData) === false) return;

    const fields = formData.object;
    const oldattr = this.test.attribute;
    foundry.utils.mergeObject(this.test, fields, { inplace: true });

    this.test.explicitBonus = fields.bonus !== null;
    this.test.fixedBonus = fields.bonus;
    const myActor = fromUuidSync(this.test.actor);

    // Perhaps the choice of skill has changed.
    if (this.test.actorType !== 'vehicle' && this.test.attribute !== oldattr) {
      const skill = myActor.system.skills?.[this.test.skillName] ?? myActor.system.customSkills?.[this.test.skillName];
      const attr = myActor.system.attributes?.[this.test.attribute];
      if (skill && attr) {
        this.test.skillValue = skill.value;
        // Need to keep any modifications to the skill as well as the adds
        if (skill.baseAttribute !== this.test.attribute)
          this.test.skillValue += (attr.value - myActor.system.attributes[skill.baseAttribute].value)
      } else if (attr && this.test.skillName === this.test.attribute) {
        // No skill, so must be a test that relies only on attribute?
        this.test.skillValue = attr.value;
      }
    }
    // Don't store separate attribute if it matches the default for the skill.
    if (this.test.attribute) {
      const skill = myActor.system.skills?.[this.test.skillName] ?? myActor.system.customSkills?.[this.test.skillName];
      if (skill && skill.baseAttribute === this.test.attribute)
        delete this.test.attribute;
    }

    if (this.mode !== 'update') {

      // Set DN Descriptor unless actively defending (in which case no DN, but we set to standard to avoid problems down the line)
      if (this.test.testType === 'activeDefense') this.test.DNDescriptor = 'standard';

      //
      // Add attack and target options if needed
      //
      if (this.test.attackOptions) {

        const myItem = this.test.itemId && myActor.items.get(this.test.itemId);
        if (
          myItem?.weaponWithAmmo &&
          !myItem.hasSufficientAmmo(this.test.burstModifier, this.test?.targets.length || (1 - this.test.targetsModifier / 2))
        ) {
          ui.notifications.warn(_loc('torgeternity.chatText.notSufficientAmmo'));
          return;
        }

        // Add Cover Modifier
        this.test.addBDs ??= 0;
        this.test.additionalDamage ??= 0;
        this.test.coverModifier ??= 0;
        this.test.vitalAreaDamageModifier ??= 0;
      }
    }

    if (CONFIG.debug.torgtest) console.debug('TestDialog.onRoll', this.test);

    const message = await renderSkillChat(this.test);
    if (message && this.options.callback) {
      this.options.callback(message);
    }
    this.close();
  }
}

export function dummyTestTargets() {
  return [{
    dummyTarget: true,
    amountBD: 0,
    bdDamageSum: 0,
    damage: 0,
  }];
}

/**
 * 
 * @param {TorgeternityToken} token 
 * @param {Boolean} applySize 
 * @param {Set[String]} attackTraits attackTraits of the attacker (if any)
 * @param {Set[String]} defenseTraits defenseTraits of the attacker (if any)
 * @returns 
 */
export function oneTestTarget(token, applySize, attackTraits, defenseTraits, testSkill, actingToken, actingItem) {
  const actor = token.actor;

  let sizeModifier;
  if (applySize) {
    switch (actor.system.details.sizeBonus) {
      case 'normal': sizeModifier = 0; break;
      case 'tiny': sizeModifier = -6; break;
      case 'verySmall': sizeModifier = -4; break;
      case 'small': sizeModifier = -2; break;
      case 'large': sizeModifier = 2; break;
      case 'veryLarge': sizeModifier = 4; break;
      default: sizeModifier = 0; break;
    }
  }

  const damageDefenses = Object.entries(actor.system.defenses.damageTraits)
    .filter(([_key, value]) => value)
    .reduce((acc, [key, value]) => (acc[key] = value, acc), {})

  let rangeModifier = 0;
  if (actingToken && actingItem?.system?.rangePenalty)
    rangeModifier = actingItem.system.rangePenalty(token.distanceToToken(actingToken));

  // Set vehicle defense if needed
  switch (actor.type) {
    case 'vehicle':
      return {
        type: actor.type,
        id: actor.id,
        actorUuid: actor.uuid,
        uuid: token.document.uuid,
        targetPic: actor.img,
        targetName: token.name,
        sizeModifier: sizeModifier,
        toughness: actor.system.defenses.toughness,
        armor: actor.system.defenses.armor,
        defenseTraits: actor.defenseTraits,
        rangeModifier,
        amountBD: 0,
        bdDamageSum: 0,
        // then vehicle specifics
        defenses: {
          ...damageDefenses,
          vehicle: actor.system.defense,
          dodge: actor.system.defense,
          unarmedCombat: actor.system.defense,
          meleeWeapons: actor.system.defense,
          intimidation: actor.system.defense,
          maneuver: actor.system.defense,
          taunt: actor.system.defense,
          trick: actor.system.defense,
          activeDefense: actor.system.defenses.activeDefense
        },
      };

    case 'threat':
    case 'stormknight':
      {
        const result = {
          type: actor.type,
          id: actor.id,
          actorUuid: actor.uuid,
          uuid: token.document.uuid,
          targetPic: actor.img,
          targetName: token.name,
          sizeModifier: sizeModifier,
          toughness: actor.system.defenses.toughness,
          armor: actor.system.defenses.armor,
          defenseTraits: actor.defenseTraits,
          rangeModifier,
          // then non-vehicle changes
          skills: actor.itemTypes.customSkill.reduce((acc, skill) => {
            acc[toCamelCase(skill.name)] = { value: skill.system.value, defenseMod: skill.system.defenseMod, baseAttribute: skill.system.baseAttribute };
            return acc;
          },
            Object.entries(actor.system.skills).reduce((acc, [skillName, skill]) => {
              acc[skillName] = { value: skill.value, defenseMod: skill.defenseMod ?? 0, baseAttribute: skill.baseAttribute }
              return acc;
            }, {})),
          attributes: Object.entries(actor.system.attributes).reduce((acc, [key, attr]) => (acc[key] = attr.value + attr.defenseMod, acc), {}),
          vulnerableModifier: actor.system.statusModifiers.vulnerable,
          darknessModifier: actor.system.statusModifiers.darkness,
          isConcentrating: actor.isConcentrating,
          amountBD: 0,
          bdDamageSum: 0,
          defenses: {
            ...damageDefenses,
            dodge: actor.system.defenses.dodge.value,
            unarmedCombat: actor.system.defenses.unarmedCombat.value,
            meleeWeapons: actor.system.defenses.meleeWeapons.value,
            intimidation: actor.system.defenses.intimidation.value,
            maneuver: actor.system.defenses.maneuver.value,
            taunt: actor.system.defenses.taunt.value,
            trick: actor.system.defenses.trick.value,
            activeDefense: actor.system.defenses.activeDefense
          },
        };

        // Check for any AEs on the defender with the `defendAgainstTrait` set
        if (attackTraits?.length || defenseTraits?.length) {
          const effects = [];
          for (const effect of actor.allApplicableEffects()) {
            // It will be suppressed, so effect.active will return false
            if (!effect.disabled && !effect.system.transferOnOutcome && effect.system.defendAgainstTrait.size) {
              let found = 0;
              const required = effect.system.defendAgainstTraitCombine === 'or' ? 1 : effect.system.defendAgainstTrait.size;
              for (const trait of effect.system.defendAgainstTrait) {
                if (testSkill === trait || attackTraits?.includes(trait) || defenseTraits?.includes(trait)) {
                  if (++found === required) break;
                }
              }
              if (found === required) effects.push(effect);
            }
          }
          const changekeys = effects.map(effect => effect.system.changes).flat().reduce((set, change) => set.add(change.key), new Set());
          for (const changekey of changekeys) {
            if (changekey === 'system.defenses.all.mod') {
              for (const field of ['defenses.dodge', 'defenses.unarmedCombat', 'defenses.meleeWeapons', 'defenses.intimidation', 'defenses.maneuver', 'defenses.taunt', 'defenses.trick']) {
                const value = foundry.utils.getProperty(result, field);
                if (typeof value !== 'number')
                  console.warn(`Non-numeric field referenced in changes of defendAgainstTrait: '${field}'`)
                else
                  foundry.utils.setProperty(result, field, applyNumericEffects(changekey, value, effects));
              }
            } else if (changekey === 'system.defenses.physical.mod') {
              for (const field of ['defenses.dodge', 'defenses.unarmedCombat', 'defenses.meleeWeapons']) {
                const value = foundry.utils.getProperty(result, field);
                if (typeof value !== 'number')
                  console.warn(`Non-numeric field referenced in changes of defendAgainstTrait: '${field}'`)
                else
                  foundry.utils.setProperty(result, field, applyNumericEffects(changekey, value, effects));
              }
            } else if (changekey === 'system.defenses.interaction.mod') {
              for (const field of ['defenses.intimidation', 'defenses.maneuver', 'defenses.taunt', 'defenses.trick']) {
                const value = foundry.utils.getProperty(result, field);
                if (typeof value !== 'number')
                  console.warn(`Non-numeric field referenced in changes of defendAgainstTrait: '${field}'`)
                else
                  foundry.utils.setProperty(result, field, applyNumericEffects(changekey, value, effects));
              }
            } else {
              const MAPPING = {
                'system.defenses.toughness': 'toughness',
                'system.defenses.armor': 'armor',
                'system.statusModifiers.vulnerable': 'vulnerableModifier',
                'system.statusModifiers.darkness': 'darknessModifier',
              }
              const field = MAPPING[changekey] ?? changekey.replace(/^system./, '').replace(/.mod$/, '');
              const value = foundry.utils.getProperty(result, field);
              if (typeof value !== 'number')
                console.warn(`Non-numeric field referenced in changes of defendAgainstTrait: '${field}'`)
              const newvalue = applyNumericEffects(changekey, value, effects);
              foundry.utils.setProperty(result, field, newvalue);
              // Armor should be included in the toughness value (and will be removed if required later)
              if (field === 'armor') result.toughness += (newvalue - value);
            }
          }
        }

        return result;
      }

    default:
      console.warn(`Unknown actor type ${oneTestTarget}`);
      return null;
  }
}

/**
 * 
 * @param {Object} test The Label for this test will be generated
 * @param {Boolean} multiline Whether a multiline label should be generated
 * @returns {String} A label for the test.
 */
export function TestDialogLabel(test, multiline) {
  let result;

  switch (test.testType) {
    case 'defeat':
      result = _loc('torgeternity.defeat.chatTitle', { attribute: _loc('torgeternity.attributes.' + test.skillName) });
      break;
    case 'attribute':
      result = `${_loc('torgeternity.attributes.' + test.skillName)} ${_loc('torgeternity.chatText.test')} `;
      break;
    case 'skill':
      result = (test.customSkill ?
        (fromUuidSync(test.actor)?.system.customSkills?.[test.skillName]?.parent.name ?? _loc('torgeternity.itemSheetDescriptions.customSkill')) :
        _loc('torgeternity.skills.' + test.skillName)) + ' ' + _loc('torgeternity.chatText.test');
      break;
    case 'interactionAttack':
    case 'attack':
      result = `${_loc('torgeternity.skills.' + test.skillName)} ${_loc('torgeternity.chatText.attack')}`;
      break;
    case 'soak':
      result = `${_loc('torgeternity.sheetLabels.soakRoll')} `;
      break;
    case 'activeDefense':
      result = `${_loc('torgeternity.sheetLabels.activeDefense')} `;
      break;
    case 'power':
      result = `${test.powerName} ${_loc('torgeternity.chatText.test')} `;
      break;
    case 'chase':
      result = `${_loc('torgeternity.chatText.chase')} `;
      break;
    case 'stunt':
      result = `${_loc('torgeternity.chatText.stunt')} `;
      break;
    case 'vehicleBase':
      result = `${_loc('torgeternity.chatText.vehicleBase')}  `;
      break;
    case 'custom':
      result = test.skillName;
      break;
    default:
      // Possibly an enricher for a custom skill that doesn't exist on the Actor
      console.log(`--TestDialogLabel: Unknown Test type: ${test.testType}`);
      result = `${test.skillName} ${_loc('torgeternity.chatText.test')}  `;
  }
  if (test.itemId) {
    const item = fromUuidSync(test.actor, { strict: false })?.items.get(test.itemId);
    if (item) {
      result +=
        `${multiline ? '<br>' : ' '}(${item.name}${item.system?.traits?.has('trademark') ? '\u2122' : ''})`;
    }
  }
  return result;
}
import { TestDialogLabel, dummyTestTargets } from './test-dialog.js';

export const TestResult = {
  UNKNOWN: 0,
  MISHAP: 1,
  FAILURE: 2,
  STANDARD: 3,
  GOOD: 4,
  OUTSTANDING: 5
}

export const TestResultKey = { // with .main or .sub
  [TestResult.UNKNOWN]: '',
  [TestResult.MISHAP]: 'mishap',
  [TestResult.FAILURE]: 'failure',
  [TestResult.STANDARD]: 'standard',
  [TestResult.GOOD]: 'good',
  [TestResult.OUTSTANDING]: 'outstanding'
}

/**
 * On entry, `test.diceroll` might contain an additional dice roll made for this test (such as BD) which need to be added
 * to the list of dice rolled for this test (the value of the roll isn't used in this routine).
 * @param test
 */
export async function renderSkillChat(test, origChatMessage) {

  if (CONFIG.debug.torgtestrender) console.debug('renderSkillChat', test);

  if (Hooks.call('torgRenderSkillChat', test, origChatMessage) === false) return;

  const dicerolled = test.dicerolled ? test.dicerolled : test.diceroll ? [test.diceroll] : [];

  for (const [key, value] of Object.entries(test)) {
    if (typeof value !== 'string' || !value.length) continue;
    const num = Number(value);
    if (isNaN(num)) continue;
    console.error(`renderSkillChat passed a number as a String! (${key} = ${value})`)
    test[key] = num;
  }

  // Check for targeting a vehicle which doesn't have an operator.
  for (const target of test.targets) {
    if (target.type === 'vehicle' && isNaN(target.defenses.dodge)) {
      ui.notifications.error(_loc('torgeternity.notifications.noVehicleOperator', { a: target.targetName }));
      return;
    }
  }

  // For non-targeted tests, ensure we iterate through the loop at least once
  if (!test.targets.length)
    test.targets = dummyTestTargets();

  test.torgDiceStyle = game.settings.get('torgeternity', 'useRenderedTorgDice');

  const testActor = fromUuidSync(test.actor);
  const testItem = test.itemId ? testActor.items.get(test.itemId) : null;

  // Handle ammo, if not opt-out. First, check if there is enough ammo, then reduce it.
  if (!test.ammoCount && testItem?.weaponWithAmmo) {
    // Ammo used is based on the targets Modifier, not the number of selected tokens (to account for Blast weapons)
    // see parameters of hasSufficientAmmo in test-dialog.js
    await testItem.reduceAmmo(test.burstModifier, (1 - test.targetsModifier / 2));
    test.ammoCount = testItem.system.ammo.value;
  }

  const useHighestDN = game.settings.get('torgeternity', 'uniqueDN') ? await highestDN(test) : undefined;
  const singleResult = (useHighestDN || (!test.isAttack && test.targets[0].dummyTarget));

  // Do we display the unskilled label for a Storm Knight?
  test.unskilledTest = (testActor.type === 'stormknight' &&
    test.testType !== 'custom' &&
    test.testType !== 'attribute' &&
    test.testType !== 'defeat' &&
    test.testType !== 'activeDefense' &&
    test.testType !== 'activeDefenseUpdate' &&
    !testActor.getSkillData(test.skillName).adds);

  // Maybe an AE wants to override rerolling on 20 (vehicles don't have skills or attributes)
  const noReroll20 = testActor.getSkillData(test.skillName)?.noReroll20 ||
    testActor.system.attributes?.[test.skillName]?.noReroll20;

  if (!test.plus3Type) {
    let attribute;
    switch (test.testType) {
      case 'custom':  // unknown attribute
        break;
      case 'attribute':
      case 'defeat':
        attribute = test.skillName;
        break;
      case 'activeDefense':  // no attribute
        break;
      case 'activeDefenseUpdate': // no attribute
        break;
      case 'skill':
      case 'interactionAttack':
      case 'attack':
        {
          const skillData = (testActor.type === 'vehicle') ? testItem.system.gunnerSkill : testActor.getSkillData(test.skillName);
          if (skillData) attribute = skillData.baseAttribute;
          break;
        }
    }
    if (attribute) {
      switch (attribute) {
        case 'charisma':
        case 'mind':
        case 'spirit':
          test.plus3type = 'mental';
          break;
        case 'strength':
        case 'dexterity':
          test.plus3type = 'physical';
          break;
      }
    }
  }

  // Apply targetRangeModifier only once to the chat message (not on chat message updates)
  const commonRange = useHighestDN || test.targets.length === 1;
  if (commonRange && !origChatMessage)
    test.rangeModifier = Math.min(0, (test.rangeModifier ?? 0) + (test.targetRangeModifier ?? 0));

  const useColorBlind = game.settings.get('torgeternity', 'useColorBlindnessColors');
  let first = true;
  for (const target of test.targets) {
    test.sizeModifier = target.sizeModifier ?? 0;
    test.vulnerableModifier = target.vulnerableModifier ?? 0;
    test.darknessModifier = Math.min(0, (target.darknessModifier ?? 0) + (test.targetDarknessModifier ?? 0));
    if (!commonRange)
      test.rangeModifier = Math.min(0, (target.rangeModifier ?? 0) + (test.targetRangeModifier ?? 0));

    //
    // Check to see if we already have a chat title from a chat card roll. If not, Set title for Chat Message in test.chatTitle //
    //
    if (!test.chatTitle) {
      test.chatTitle = TestDialogLabel(test, true);
    }

    //
    // Establish DN for this test based on test.DNDescriptor //
    //
    const DN = useHighestDN ?? individualDN(test, target);

    //
    // -----------------------Determine Bonus---------------------------- //

    // Generate roll, if needed
    if (test.rollTotal === 0 && !test.explicitBonus) {
      // Generate dice roll
      const dice = (test.unskilledTest || noReroll20) ? '1d20x10' : '1d20x10x20';

      test.diceroll = await foundry.dice.Roll.create(dice).evaluate();
      dicerolled.push(test.diceroll);
      if (test.isFav && test.disfavored) {
        test.isFav = false;
        test.disfavored = false;
        test.chatNote += _loc('torgeternity.sheetLabels.favDis');
      }
      if (!test.isFav) test.hideFavButton = true;
      if (test.disfavored) {
        // even if explosion occured, we keep first die
        test.rollTotal = test.diceroll.dice[0].results[0].result;
        if (test.diceroll.dice[0].results.length > 1) {
          // => explosion occured, so remove disfavored
          test.disfavored = false;
          test.chatNote += _loc('torgeternity.sheetLabels.explosionCancelled');
        }
      } else test.rollTotal = test.diceroll.total;

      // Check for Disconnection
      if (!test.ignoreContradictions && testItem && test.rollTotal <= 4) {

        if (test.rollTotal <= Number(testItem.contradictionCase)) {

          function axiomLabels(label, axiomField, failures) {
            if (!failures) return null;
            const result = []
            for (const failure of failures)
              result.push(_loc(`torgeternity.chatText.disconnection.${label}`, {
                axiom: _loc(CONFIG.torgeternity.axioms[failure.axiom]),
                actorType: _loc(CONFIG.Actor.typeLabels[testActor.type]),
                itemName: testItem.name,
                itemAxiom: failure.item,
                [axiomField]: failure.max
              }))
            return result;
          }

          test.disconnection = _loc('torgeternity.chatText.disconnection.base', {
            diceTotal: test.rollTotal,
            itemName: testItem.name,
          })
          test.disconnectionZone = axiomLabels('zoneLabel', 'zoneAxiom', testItem.zoneContradictions);
          test.disconnectionActor = axiomLabels('actorLabel', 'actorAxiom', testItem.actorContradictions);

          if (game.settings.get('torgeternity', 'autoDisconnect'))
            testActor.toggleStatusEffect('disconnected', { active: true })
        }
      }
    }

    // Add the dices list in test (either from original roll above, or from extra BD roll)
    // add the dices only once, not for each target
    if (first && test.diceroll) {
      // to avoid errors if +3 cards
      const values = test.diceroll.dice[0].results.filter(r => r.active);
      if (test.diceroll.dice[0].method === 'manual' && game.settings.get('torgeternity', 'showManualRolls'))
        for (const value of values) value.manual = true;
      // BD were added to testTarget.bonusDiceList in TorgeternityChatLog.onBd
      if (test.diceroll.dice[0]._faces !== 6)
        test.diceList = test.diceList ? test.diceList.concat(values) : values;
    }

    //
    // Get current bonus and make + label visible if number is positive
    //
    // Initialize upTotal, possibilityTotal, heroTotal, and dramaTotal at zero, if necessary
    test.upTotal ??= 0;
    test.possibilityTotal ??= 0;
    test.heroTotal ??= 0;
    test.dramaTotal ??= 0;

    // Calculate combinedRollTotal
    if (!test.explicitBonus) {
      test.combinedRollTotal = test.rollTotal + test.upTotal + test.possibilityTotal + test.heroTotal + test.dramaTotal;
      test.bonus = torgBonus(test.combinedRollTotal);
      if (test.multiModifier && game.settings.get('torgeternity', 'saveMultiAction'))
        game.combat?.getCombatantsByActor(testActor)?.shift()?.setMultiAction(test.bonus, test.multiModifier);
      if (test.combinedRollTotal >= 60) test.possibleGlory = true;
    } else {
      test.bonus = test.fixedBonus;
      test.rollTotal = undefined;
      test.combinedRollTotal ??= '-'; // Only set if undefined
    }

    // Raise bonus to 1 if actively defending
    if (test.testType === 'activeDefense' || test.testType === 'activeDefenseUpdate') {
      if (test.bonus < 1) test.bonus = 1;
    }

    function modifierString(label, value) {
      let result = _loc(label);
      if (typeof value === 'number') result += ` (${value.signedString()})`
      return result;
    }

    // Set Modifiers and Chat Content Relating to Modifiers
    test.modifiers = 0;
    test.modifierText = '';

    // No modifiers apply to custom rolls (i.e. Periculum)
    if (!test.ignoreModifiers) {
      let modifiers = [];

      if (test.testType === 'soak') {
        test.vulnerableModifier = 0;
        test.darknessModifier = 0;
        test.rangeModifier = 0;
      }

      if (test.woundModifier < 0) {
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.wounds', test.woundModifier));
        test.modifiers += test.woundModifier;
      }

      if (test.stymiedModifier < 0) {
        if (test.stymiedModifier === -2) {
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.stymied', -2));
          test.modifiers += -2;
        } else if (test.stymiedModifier === -4) {
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.veryStymied', -4));
          test.modifiers += -4;
        }
      }

      // Only apply concentration modifier if a relevant skill (or a concentration check)
      if (test.concentratingModifier < 0) {
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.concentrating', test.concentratingModifier));
        test.modifiers += test.concentratingModifier;
      }
      if (test.darknessModifier < 0) {
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.darkness', test.darknessModifier));
        test.modifiers += test.darknessModifier;
      }

      if (test.waitingModifier < 0) {
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.waiting', test.waitingModifier));
        test.modifiers += test.waitingModifier;
      }

      if (test.movementModifier < 0) {
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.running', test.movementModifier));
        test.modifiers += -2;
      }

      if (test.multiModifier < 0) {
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.multiAction', test.multiModifier));
        test.modifiers += test.multiModifier;
      }

      if (test.targetsModifier < 0) {
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.multiTarget', test.targetsModifier));
        test.modifiers += test.targetsModifier;
      }

      if (test.other1Modifier) {
        modifiers.push(modifierString(test.other1Description, test.other1Modifier));
        test.modifiers += test.other1Modifier;
      }

      if (test.other2Modifier) {
        modifiers.push(modifierString(test.other2Description, test.other2Modifier));
        test.modifiers += test.other2Modifier;
      }

      if (test.other3Modifier) {
        modifiers.push(modifierString(test.other3Description, test.other3Modifier));
        test.modifiers += test.other3Modifier;
      }

      // Apply target-related modifiers
      if (!target.dummyTarget) {
        // Apply the size modifier in appropriate circumstances
        if (test.applySize && test.sizeModifier) {
          test.modifiers += test.sizeModifier;
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.targetSize', test.sizeModifier));
        }

        // Apply target vulnerability modifier
        if (test.vulnerableModifier === 2) {
          test.modifiers += test.vulnerableModifier;
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.targetVulnerable', test.vulnerableModifier));
        } else if (test.vulnerableModifier === 4) {
          test.modifiers += test.vulnerableModifier;
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.targetVeryVulnerable', test.vulnerableModifier));
        }
      }

      if (test.calledShotModifier) {
        test.modifiers += test.calledShotModifier;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.calledShot', test.calledShotModifier));
      }

      if (test.burstModifier) {
        test.modifiers += test.burstModifier;
        if (test.burstModifier === 2) {
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.shortBurst', test.burstModifier));
        } else if (test.burstModifier === 4) {
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.longBurst', test.burstModifier));
        } else if (test.burstModifier === 6) {
          modifiers.push(modifierString('torgeternity.chatText.check.modifier.heavyBurst', test.burstModifier));
        }
      }

      if (test.allOutFlag) {
        test.modifiers += 4;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.allOutAttack', 4));

        // if it's an all-out-attack, apply very vulnerable to attacker
        // duration = 2 since it is testActor's current turn, and the duration decreases at the END of each turn
        if (first) await testActor.setVeryVulnerable(testActor.uuid, 2);
      }

      if (test.aimedFlag) {
        test.modifiers += 4;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.aimedShot', 4));
      }

      if (test.blindFireFlag) {
        test.modifiers += -6;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.blindFire', -6));
      }

      if (test.concealmentModifier) {
        test.modifiers += test.concealmentModifier;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.targetConcealment', test.concealmentModifier));
      }

      if (test.rangeModifier) {
        test.modifiers += test.rangeModifier;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.targetRange', test.rangeModifier));
      }

      if (test.testType === 'power' && test.powerModifier) {
        test.modifiers += test.powerModifier;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.powerModifier', test.powerModifier));
      }

      // Apply vehicle-related modifiers
      if (test.testType === 'chase' || test.testType === 'stunt' || test.testType === 'vehicleBase') {
        if (test.maneuverModifier) {
          test.modifiers += test.maneuverModifier;
          modifiers.push(modifierString('torgeternity.stats.maneuverModifier', test.maneuverModifier));
        }
      }

      if (test.testType === 'chase' && test.speedModifier) {
        test.modifiers += test.speedModifier;
        modifiers.push(modifierString('torgeternity.stats.speedModifier', test.speedModifier));
      }

      if (!test.combinedAction) test.combinedAction = {};
      test.combinedAction.torgBonus = getTorgValue(test.combinedAction.participants ?? 1);
      if (test.combinedAction.torgBonus > 0) {
        test.modifiers += test.combinedAction.torgBonus;
        modifiers.push(modifierString('torgeternity.chatText.check.modifier.combinedAction', test.combinedAction.torgBonus));
      }

      if (modifiers.length) {
        test.modifierText = `<p>${modifiers.sort().join('<br>')}</p>`;
        if (!singleResult && test.targets.length > 1) target.modifierText = test.modifierText;
      }
    }

    // Add +3 cards to bonus
    // Initialize cardsPlayed if null
    test.cardsPlayed ??= 0;
    test.bonus += test.cardsPlayed * 3;

    const rollResult = test.skillValue + test.bonus + test.modifiers;

    // Handle numeric value in DNDescriptor
    let actionTotalContent = `${_loc('torgeternity.chatText.check.result.actionTotal')} ${rollResult} vs. ${DN} `;
    if (isNaN(Number(test.DNDescriptor))) actionTotalContent += _loc('torgeternity.dnTypes.' + test.DNDescriptor);
    if (singleResult)
      test.actionTotalContent = actionTotalContent;
    else
      target.actionTotalContent = actionTotalContent;

    // Determine Outcome
    let outcomeColor;
    const testDifference = rollResult - DN;

    if (test.testType === 'power') test.showBacklashButtons = (testDifference < 0);

    if (
      test.rollTotal === 1 &&
      !(test.testType === 'activeDefenseUpdate' || test.testType === 'activeDefense')
    ) {
      // Roll 1 and not defense = Mishap
      test.resultText = _loc('torgeternity.chatText.check.result.mishap');
      test.result = TestResult.MISHAP;
      if (test.testType === 'soak') target.soakWounds = 0;
    } else if (testDifference < 0) {
      test.resultText = _loc('torgeternity.chatText.check.result.failure');
      test.result = TestResult.FAILURE;
      if (test.testType === 'soak') target.soakWounds = 0;
    } else if (testDifference < 5) {
      test.resultText = _loc('torgeternity.chatText.check.result.standardSuccess');
      test.result = TestResult.STANDARD;
      if (test.testType === 'soak') target.soakWounds = 1;
      if (testItem?.system?.standard) test.extraResult = testItem.system.standard;
    } else if (testDifference < 10) {
      test.resultText = _loc('torgeternity.chatText.check.result.goodSuccess');
      test.result = TestResult.GOOD;
      if (test.testType === 'soak') target.soakWounds = 2;
      if (testItem?.system?.good) test.extraResult = testItem.system.good;
    } else {
      test.resultText = _loc('torgeternity.chatText.check.result.outstandingSuccess');
      test.result = TestResult.OUTSTANDING;
      if (test.testType === 'soak') target.soakWounds = 'all';
      if (testItem?.system?.outstanding) test.extraResult = testItem.system.outstanding;
    }
    test.resultTextClass = TestResultKey[test.result];
    if (useColorBlind)
      test.resultTextClass += ' colorblind';
    else if (singleResult)
      test.resultTextClass += ' shadow';

    test.showApplySoak = (test.testType === 'soak' && target.soakWounds);

    // Show the "Apply Effects" button if the test has an effect that can be applied
    test.effects = testActor.effects.filter(ef => appliesToTest(ef, test, target)).map(ef => ef.uuid);
    if (testItem) {
      test.effects = test.effects.concat(testItem.effects.filter(ef => appliesToTest(ef, test, target)).map(ef => ef.uuid));
      if (testItem.system?.loadedAmmo) {
        const ammo = testActor.items.get(testItem.system.loadedAmmo);
        if (ammo) test.effects.push(...ammo.effects.filter(ef => appliesToTest(ef, test, target)).map(ef => ef.uuid));
      }
    }
    test.showApplyEffects = test.effects.map(fx => fromUuidSync(fx)).filter(fx => fx.transfersToActor).map(fx => fx.name);
    target.showApplyEffects = test.effects.map(fx => fromUuidSync(fx)).filter(fx => fx.transfersToTarget).map(fx => fx.name);

    // Approved Action Processing
    target.successfulDefendApprovedAction = false;
    test.successfulApprovedAction = false;
    if (test.result < TestResult.STANDARD) {
      // "Defend is successful once an attack or interaction misses the hero."
      if (target.type === 'stormknight' &&
        (test.testType === 'attack' || test.testType === 'interactionAttack') &&
        game.combat?.approvedActions?.includes('defend') &&
        target.defenses.activeDefense)
        target.successfulDefendApprovedAction = true;
    } else {
      if (testActor.type === 'stormknight' && isApprovedAction(test))
        test.successfulApprovedAction = true;
    }

    // Concentration
    if (first && test.result >= TestResult.STANDARD && testItem?.system.requiresConcentration && !test.concentratingId) {
      test.concentratingId = (await testActor.addConcentration(testItem))?.uuid;
      ChatMessage.implementation.create({
        speaker: ChatMessage.implementation.getSpeaker({ actor: testActor }),
        content: _loc('torgeternity.chatText.concentration.start', { itemName: testItem.name })
      })
    }

    if (test.testType === 'reconnect' && test.result >= TestResult.STANDARD) {
      test.showReconnect = true;
    }
    // Choose Text to Display as Result
    if (testActor.isDisconnected) {
      test.possibilityClass = 'hidden';
      test.heroClass = 'hidden';
      test.dramaClass = 'hidden';
    }

    if (test.result === TestResult.MISHAP) {
      if (test.attackTraits?.includes('fragile')) {
        test.extraResult = _loc('torgeternity.chatText.check.result.fragileBroken', { itemName: testItem.name });
      }
      test.skillRollMenuStyle = 'hidden';
      if (test.testType === 'soak')
        test.chatNote =
          _loc('torgeternity.sheetLabels.soakNull') +
          _loc('torgeternity.sheetLabels.possSpent');

    } else if (test.testType === 'soak') {
      if (target.soakWounds > 0) {
        test.chatNote =
          `${target.soakWounds} ` +
          _loc('torgeternity.sheetLabels.soakValue') +
          _loc('torgeternity.sheetLabels.possSpent');
      } else if (target.soakWounds === 'all') {
        test.chatNote =
          _loc('torgeternity.sheetLabels.soakAll') +
          _loc('torgeternity.sheetLabels.possSpent');
      } else {
        test.chatNote =
          _loc('torgeternity.sheetLabels.soakNull') +
          _loc('torgeternity.sheetLabels.possSpent');
      }
      // Create and Manage Active Effect if SK is Actively Defending (thanks Durak!)

    } else if (test.testType === 'activeDefense') {
      // Click on defense
      const oldAD = testActor.activeDefense; // Search for an ActiveDefense effect
      if (oldAD) {
        // if present, reset by deleting
        oldAD.delete();
        return ChatMessage.implementation.create({
          // Simple chat message for information
          speaker: ChatMessage.implementation.getSpeaker({ actor: testActor }),
          content: _loc('torgeternity.chatText.check.result.resetDefense'), // Need to be implemented if incorporated
        });
      } else {
        await testActor.setActiveDefense(test.bonus);
        test.testType = 'activeDefenseUpdate';
        test.resultText = '+ ' + test.bonus;
        test.resultTextClass = '';
      }

    } else if (test.testType === 'activeDefenseUpdate') {
      // update bonus in case of bonus roll possibility / up
      // Delete Existing Active Effects
      testActor.activeDefense?.delete();
      if (test.bonus < 1) test.bonus = 1;
      test.resultText = '+ ' + test.bonus;
      test.resultTextClass = '';
      // Create new set of active effects
      testActor.setActiveDefense(test.bonus);
    }

    // If an attack, calculate and display damage
    if (test.isAttack) {
      // Add damage modifier for vital area hits, if necessary
      let adjustedDamage = target.damage ?? 0;
      if (test.vitalAreaDamageModifier) {
        adjustedDamage = target.damage + test.vitalAreaDamageModifier;
      }
      // add additional Damage from roll dialogue
      if (test?.additionalDamage && !test.explicitBonus) {
        adjustedDamage += test?.additionalDamage;
      }
      if (test.combinedAction.forDamage && test.combinedAction.torgBonus) {
        adjustedDamage += test.combinedAction.torgBonus;
      }

      // Check for whether a target is present and turn on display of damage sub-label
      if (!target.dummyTarget) {
        const effects = test.effects?.map(fxid => fromUuidSync(fxid));
        if (!test.fxApplied && effects) {
          //test.fxApplied = true;
          adjustedDamage = applyNumericEffects('test.damage', adjustedDamage, effects);
        }
        // NOTE: target.toughness already includes target.armour
        target.adjustedToughness = target.toughness - target.armor;
        // If armor and cover can assist, adjust toughness based on AP effects and cover modifier
        if (test.applyArmor && !test.attackTraits.includes('ignoresArmor')) {
          // "fullBody" armor still protects against an attack with the "lowestArmor" trait.
          const armor = ((test.attackTraits.includes('lowestArmor') && !target.defenseTraits.includes('fullBody')) ? 0 : target.armor) +
            getExtraProtection(test.attackTraits, target.defenses, 'Armor');
          const weaponAP = applyNumericEffects('test.weaponAP', test.weaponAP, effects);
          target.adjustedToughness += Math.max(0, armor - weaponAP) + test.coverModifier;
        }

        // Generate damage description and damage sublabel
        if (test.result < TestResult.STANDARD) {
          target.damageDescription = _loc('torgeternity.chatText.check.result.noDamage');
          target.damageSubDescription = _loc('torgeternity.chatText.check.result.attackMissed');
          target.showApplyDamage = false;
          //target.showBD = false;  // hidden by default (and should remain undefined so it can be set to True if the test is improved to a Success)
          if (test.attackTraits?.includes('unwieldy')) {
            target.damageDescription += ` (${_loc('torgeternity.traits.unwieldy')})`;
            test.showActorApplyVeryVulnerable = true;
          }

        } else {
          // Cancel the "unwieldy" which might have been set if previously a failure
          test.showActorApplyVeryVulnerable &&= false;
          // Maybe now good enough to have some BD on it
          if (!target.soakWounds) target.showBD ??= true;

          // Extra BDs based on level success (but this is called many times, so ensure total of 0, 1 or 2 is maintained)
          target.addBDs ??= test.addBDs;
          if (game.settings.get('torgeternity', 'autoRollBD')) {
            target.autoBDs ??= 0;
            if (test.result === TestResult.OUTSTANDING) {
              if (target.autoBDs < 2) target.addBDs += (2 - target.autoBDs);
              target.autoBDs = 2;
            } else if (test.result === TestResult.GOOD) {
              if (!target.autoBDs) target.addBDs += 1;
              target.autoBDs = 1;
            }
          }

          // Add BDs if applicable as this should only be rolled if the test is successful
          if (target.addBDs && !test.explicitBonus) {
            const iteratedRoll = await rollBonusDie(test.trademark, target.addBDs);
            dicerolled.push(iteratedRoll);
            const bdDamage = iteratedRoll.total;
            target.bonusDiceList = target.bonusDiceList ? target.bonusDiceList.concat(iteratedRoll.dice[0].results) : iteratedRoll.dice[0].results;
            target.amountBD += target.addBDs;
            target.addBDs = 0;

            target.bdDamageSum += bdDamage;
            target.damage += bdDamage;
            adjustedDamage += bdDamage;
          }
          // adjustedDamage is already computed from test.damage
          // then modify test.damage for following future computation, and modify the adjustedDamage
          const damage = torgDamage(adjustedDamage, target.adjustedToughness, {
            attackTraits: test.attackTraits,
            defenseTraits: target?.defenseTraits,
            soakWounds: target.soakWounds,
            effects
          });

          target.showApplyDamage = (damage.wounds || damage.shocks);
          target.damageDescription = damage.label;
          target.damageSubDescription =
            `${_loc('torgeternity.chatText.check.result.damage')} ${adjustedDamage} vs. ${target.adjustedToughness} ${_loc('torgeternity.chatText.check.result.toughness')}`;

          // 'stagger' trait on a weapon inflicts STYMIED after any damage is dealt.
          if ((damage.shocks > 0 || damage.wounds > 0) && test.attackTraits?.includes('stagger')) {
            target.showApplyStymied = true;
          }
        }
      } else {
        // Roll with no targets
        target.damageDescription = `${adjustedDamage} ${_loc('torgeternity.chatText.check.result.damage')}`;
      }
    } else if (test.testType === 'defeat') {
      if (test.result === TestResult.STANDARD)
        test.defeatInjury = 'permanent'
      else if (test.result === TestResult.GOOD)
        test.defeatInjury = 'temporary';

      // Use non-translated strings to lookup key
      test.defeatMain = _loc(`torgeternity.defeat.${TestResultKey[test.result]}.main`, { name: testActor.name });
      test.defeatSub = _loc(`torgeternity.defeat.${TestResultKey[test.result]}.sub`, { name: testActor.name });
    } else if (test.isConcentrationCheck) {
      test.showCancelConcentration = (test.result < TestResult.STANDARD);
    }

    // Label as Skill vs. Attribute Test and turn on BD option if needed
    if (
      test.testType === 'skill' ||
      test.testType === 'reconnect' ||
      test.testType === 'interactionAttack' ||
      test.testType === 'chase' ||
      test.testType === 'stunt' ||
      test.testType === 'vehicleBase'
    ) {
      test.typeLabel = _loc('torgeternity.chatText.skillTestLabel');
    } else if (test.testType === 'attack') {
      test.typeLabel = _loc('torgeternity.chatText.skillTestLabel');
    } else if (test.testType === 'power') {
      test.typeLabel = _loc('torgeternity.chatText.skillTestLabel');
    } else if (test.testType === 'custom') {
      test.typeLabel = _loc('torgeternity.chatText.skillTestLabel');
      test.resultTextClass = 'hidden';
      test.upClass = 'hidden';
    } else {
      test.typeLabel = _loc('torgeternity.chatText.attributeTestLabel');
    }
    test.typeLabel += ' ';

    // Always store the results for this target
    if (!useHighestDN) {
      target.resultText = test.resultText;
      target.resultTextClass = test.resultTextClass;
    }

    // Highlight the UP button if the Drama Card shows UP.
    // get disposition from prototype Token if there's no real token.
    const token = testActor.getActiveTokens(false, true)?.[0] || testActor.prototypeToken;  // (linked, document [rather than PlaceableObject])
    if (game.combat?.active && token &&
      ((token.disposition === CONST.TOKEN_DISPOSITIONS.FRIENDLY && game.combat.heroConflict === 'up') ||
        (token.disposition === CONST.TOKEN_DISPOSITIONS.HOSTILE && game.combat.villainConflict === 'up')))
      test.upClass = 'drama-up';

    // Disable unavailable menu options (Note: possibilities are always available)

    if (test.upTotal > 0 && test.upClass !== 'hidden') test.upClass = 'disabled';
    if (test.heroTotal > 0 && test.heroClass !== 'hidden') test.heroClass = 'disabled';
    if (test.dramaTotal > 0 && test.dramaClass !== 'hidden') test.dramaClass = 'disabled';

    if (test.actorType === 'threat') {
      test.heroClass = 'hidden';
      test.dramaClass = 'hidden';
      test.hidePlus3 = true;
    }

    if (test.testType === 'interactionAttack' && test.result >= TestResult.STANDARD) {
      target.showApplyDamage = false;
      if (!target.dummyTarget) {
        target.showApplyStymied = true;
        target.showApplyVulnerable = true;
      }
    }

    first = false;
  } // for each target

  // Don't store `test.diceroll` inside the chat message
  const newroll = test.diceroll;
  delete test.diceroll;

  const messageMode = game.settings.get("core", "messageMode");
  const flavor = (messageMode === 'public') ? '' : _loc(CONFIG.ChatMessage.modes[messageMode].label);
  let message;
  if (origChatMessage) {
    message = origChatMessage.update({
      rolls: dicerolled ? origChatMessage.rolls.concat(dicerolled) : origChatMessage.rolls,
      flavor,
      system: test,
      // Don't overwrite the flags field, since modules might have added their own stuff.
    })
  } else {
    message = ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor: testActor }),
      type: 'action',
      rolls: dicerolled,
      flavor,
      flags: test.itemId ? { torgeternity: { itemId: test.itemId } } : {}, // for Automated Animations module 
      system: test,
    },
      { messageMode });
  }

  if (game.settings.get('torgeternity', 'unTarget')) {
    // see leftClickRelease in Foundry code
    if (game.canvas) await game.user._onUpdateTokenTargets();
    await game.user.broadcastActivity({ targets: [] });
  }

  return message;
}

/**
 *
 * @param rollTotal
 */
function torgBonus(rollTotal) {
  const VALUES = [0,  // index 0 is inused
    -10, -8, -6, -6, -4, -4, -2, -2, -1, -1,
    0, 0, 1, 1, 2, 3, 4, 5, 6, 7];
  rollTotal = Math.floor(rollTotal);  // Favored reroll sets minimum roll to 1.1 to avoid MISHAP
  return (rollTotal <= 20) ? VALUES[rollTotal] : (7 + Math.ceil((rollTotal - 20) / 5));
}

/**
 *
 * @param {Boolean} isTrademark Is this roll with the perk of trademark weapon?
 * @param {Number} amount The amount of BDs that is ought to roll
 */
export async function rollBonusDie(isTrademark, amount = 1) {
  // roll twice and keep highest:  {d6x5max5, d6x5max5}kh
  return foundry.dice.Roll.create(`${amount}d6${isTrademark ? 'rr1' : ''}x6max5`).evaluate();
}

/**
 *
 * @param damage
 * @param toughness
 */
export function torgDamage(damage, toughness, options) {
  const damageDiff = Number(damage) - Number(toughness);
  let result;
  if (damageDiff < -5) {
    result = { shocks: 0, wounds: 0 }
  } else if (damageDiff < 0) {
    result = { shocks: 1, wounds: 0 }
  } else if (damageDiff < 5) {
    result = { shocks: 2, wounds: 0 }
  } else {
    const wounds = Math.floor(damageDiff / 5);
    result = { shocks: wounds * 2, wounds: wounds }
  }

  return torgDamageModifiers(result, options);
}


export function applyNumericChange(value, change) {
  // DataModel.applyField
  // DataField.applyChange
  const delta = parseInt(change.value);
  if (isNaN(delta)) return value;  // value MUST be a number

  switch (change.type) {
    case "add": return value + delta;
    case "subtract": return value - delta;
    case "multiply": return value * delta;
    case "override": return delta;
    case "upgrade": return Math.max(value, delta);
    case "downgrade": return Math.min(value, delta);
    default:  // custom
      return value;
  }
}

/**
 * 
 * @param {String} fieldname 
 * @param {Number} fromvalue 
 * @param {ActiveEffects[]} effects 
 * @returns 
 */

export function applyNumericEffects(fieldname, origvalue, effects) {
  if (!effects) return origvalue;

  // Get changes into a sorted list in priority order
  const changes = effects.filter(fx => fx && !fx.transferOnOutcome)
    .map(fx => fx.system.changes.filter(ch => ch.key === fieldname)).flat(1)
    .sort((a, b) => (a.priority ?? (a.mode * 10)) - (b.priority ?? (b.mode * 10)));

  // DataModel.applyField
  let value = origvalue;
  changes.forEach(change => { value = applyNumericChange(value, change) });
  return value;
}

export function torgDamageModifiers(result, options) {
  let { attackTraits, defenseTraits, soakWounds } = options;

  const flags = [];
  const traits = (attackTraits ?? []).concat(defenseTraits ?? [])

  // Check for extra soak/wounds from AE
  if (options.effects) {
    result.wounds = applyNumericEffects('test.wounds', result.wounds, options.effects);
    result.shocks = applyNumericEffects('test.shock', result.shocks, options.effects);
  }

  if (soakWounds) {
    if (soakWounds === 'all') {
      result.wounds = 0;
      result.shocks = 0;
    } else {
      result.wounds = Math.max(0, result.wounds - soakWounds);
      result.shocks = 0;
    }
  }

  if (result.wounds > 0 && traits?.includes('dazing')) {
    flags.push(_loc('torgeternity.traits.dazing'));
    result.wounds -= 1;
    result.shocks += 3;
  }
  if (result.shocks > 0 && traits?.includes('painful')) {
    flags.push(_loc('torgeternity.traits.painful'));
    result.shocks += 1;
  }
  if (result.wounds > 0 && traits?.includes('ignoreWounds')) {
    flags.push(_loc('torgeternity.traits.ignoreWounds'));
    result.wounds = 0;
  }
  if (result.shocks > 0 && traits?.includes('ignoreShock')) {
    flags.push(_loc('torgeternity.traits.ignoreShock'));
    result.shocks = 0;
  }

  if (result.shocks > 0 || result.wounds > 0) {
    result.label = (result.wounds > 0) ? `${result.wounds} ${_loc('torgeternity.stats.wounds')}` : '';

    if (result.shocks > 0) {
      if (result.label.length) result.label += ' + ';
      result.label += `${result.shocks} ${_loc('torgeternity.stats.shock')}`;
    }
    if (traits?.includes('stagger')) flags.push(_loc('torgeternity.traits.stagger'));
  } else {
    result.label = _loc('torgeternity.chatText.check.result.noDamage');
  }
  if (flags.length) result.label += ` (${flags.join(', ')})`;

  return result;
}

export function torgHealing(actor, result, options = {}) {
  // Clamp values to max amount that actor can be healed.
  if (actor.system.shock.value + result.shocks < 0)
    result.shocks = -actor.system.shock.value;
  if (actor.system.wounds.value + result.wounds < 0)
    result.wounds = -actor.system.wounds.value;

  if (result.shocks || result.wounds) {
    result.label = (result.wounds < 0) ? `${-result.wounds} ${_loc('torgeternity.stats.wounds')}` : '';
    if (result.shocks < 0) {
      if (result.label.length) result.label += ' + ';
      result.label += `${-result.shocks} ${_loc('torgeternity.stats.shock')}`;
    }
  } else {
    result.label = _loc('torgeternity.chatText.check.result.noHealing');
  }
  return result;
}

/**
 * Return the Torg value for a given number
 * This could probably be simplified by using the formula for the famous Torg algorhythm
 *
 * @param myNumber
 */
export function getTorgValue(myNumber) {
  if (myNumber <= 1) return 0;
  if (myNumber === 2) return 1;
  if (myNumber === 3) return 2;
  if (myNumber < 6) return 3;
  if (myNumber < 10) return 4;
  if (myNumber < 15) return 5;
  if (myNumber < 25) return 6;
  if (myNumber < 40) return 7;
  if (myNumber < 60) return 8;
  if (myNumber < 100) return 9;
  if (myNumber < 150) return 10;
  if (myNumber < 250) return 11;
  if (myNumber < 400) return 12;
  if (myNumber < 600) return 13;
  if (myNumber < 1000) return 14;
  if (myNumber < 1500) return 15;
  if (myNumber < 2500) return 16;
  if (myNumber < 4000) return 17;
  if (myNumber < 6000) return 18;
  if (myNumber < 10000) return 19;
  if (myNumber < 15000) return 20;
  if (myNumber < 25000) return 21;
  if (myNumber < 40000) return 22;
  if (myNumber < 60000) return 23;
  if (myNumber < 100000) return 24;
  if (myNumber < 150000) return 25;
  if (myNumber < 250000) return 26;
  if (myNumber < 400000) return 27;
  if (myNumber < 600000) return 28;
  if (myNumber < 1000000) return 29;
  if (myNumber < 1500000) return 30;
  if (myNumber < 2500000) return 31;
  if (myNumber < 4000000) return 32;
  if (myNumber < 6000000) return 33;
  if (myNumber < 10000000) return 34;
  if (myNumber < 15000000) return 35;
  if (myNumber < 25000000) return 36;
  if (myNumber < 40000000) return 37;
  if (myNumber < 60000000) return 38;
  if (myNumber < 100000000) return 39;
  if (myNumber < 150000000) return 40;
  if (myNumber < 250000000) return 41;
  if (myNumber < 400000000) return 42;
  if (myNumber < 600000000) return 43;
  if (myNumber < 1000000000) return 44;
  if (myNumber < 1500000000) return 45;
  if (myNumber < 2500000000) return 46;
  if (myNumber < 4000000000) return 47;
  if (myNumber < 6000000000) return 48;
  if (myNumber < 10000000000) return 49;
  if (myNumber < 15000000000) return 50;
  if (myNumber < 25000000000) return 51;
  if (myNumber < 40000000000) return 52;
  if (myNumber < 60000000000) return 53;
  if (myNumber < 100000000000) return 54;
  if (myNumber < 150000000000) return 55;
  if (myNumber < 250000000000) return 56;
  if (myNumber < 400000000000) return 57;
  if (myNumber < 600000000000) return 58;
  return 59;
}

function individualDN(test, target) {

  let base = target.defenses?.activeDefense ?? 0;

  if (typeof test.DNDescriptor === 'string' && test.DNDescriptor.startsWith('target')) {
    let onTarget = test.DNDescriptor.slice(6);
    onTarget = onTarget.at(0).toLowerCase() + onTarget.slice(1);
    base += getExtraProtection(test.attackTraits, target.defenses, 'Defense');
    if (onTarget === 'vehicleDefense')
      return target.defenses?.vehicle ?? 0;
    if (foundry.utils.hasProperty(target.attributes, onTarget))
      return target.attributes[onTarget] + base;
    if (foundry.utils.hasProperty(target.defenses, onTarget))
      return target.defenses[onTarget] + base;
    if (foundry.utils.hasProperty(target.skills, onTarget)) {
      const skill = target.skills[onTarget];
      return base + ((skill.value && skill.value !== '-')
        ? (skill.value + skill.defenseMod)
        : target.attributes[skill.baseAttribute]);
    }
  }

  switch (test.DNDescriptor) {
    case 'fixedNumber':
      return test.DNfixed ?? 0;
    // Simple DNs
    case 'veryEasy':
      return 6;
    case 'easy':
      return 8;
    case 'standard':
      return 10;
    case 'challenging':
      return 12;
    case 'hard':
      return 14;
    case 'veryHard':
      return 16;
    case 'heroic':
      return 18;
    case 'nearImpossible':
      return 20;

    // Special Case
    case 'targetWillpowerMind':
      return base + target.skills.willpower?.value
        ? target.skills.willpower.value + target.skills.willpower.defenseMod - target.attributes.spirit + target.attributes.mind
        : target.attributes.mind;

    case 'highestSpeed':
      // Find the fastest participant in the active combat
      let highestSpeed = 0;
      for (const combatant of game.combat.turns) {
        if (!combatant.actor) continue;
        const combatantSpeed = (combatant.actor.type === 'vehicle') ?
          combatant.actor.system.topSpeed.value :
          getTorgValue(combatant.actor.system.other.run);
        if (combatantSpeed > highestSpeed) {
          highestSpeed = combatantSpeed;
        }
      }
      return base + highestSpeed;
    case 'targetVehicleDefense':
      return base + (target.defenses?.vehicle ?? 0);
    default:
      return 10;
  }
}

async function highestDN(test) {
  let highest = 0;
  for (const target of test.targets) {
    highest = Math.max(highest, individualDN(test, target));
  }
  return highest;
}

function isApprovedAction(test) {
  if (!game.combat?.approvedActions) return false;

  // maneuver, trick, taunt, intimidate, any, attack, defend, "any multi-action"
  for (const action of game.combat.approvedActions) {
    switch (action) {
      case 'any':
        return true;
      case 'intimidate':
        // Drama Card: intimidate
        // Skill: intimidation
        if (test.testType === 'interactionAttack' && test.skillName === 'intimidation') return true;
        break;
      case 'maneuver':
      case 'taunt':
      case 'trick':
        // interactionAttack = intimidate, maneuver, taunt, trick
        if (test.testType === 'interactionAttack' && test.skillName === action) return true;
        break;
      case 'attack':
        if (test.testType === 'attack') return true;
        break;
      case 'multiAction':
        if (test.multiModifier) return true;
        break;
      case 'defend':
        // defend ("Defend is successful once an attack or interaction misses the hero.")
        break;
      default:
        console.info(`Unrecognised Approved Action: '${action}'`)
        break;
    }
  }
  return false;
}
/**
 * For each '*Damage' trait in 'attackTraits' look for a corresponding "*${protection}" in defenseTraits.
 * If found, then return the numeric value for that defensive trait.
 * @param {String[]} attackerTraits The attack traits of the attacker
 * @param {String[]} targetDefenses The defenses of the target
 * @param {String} protection The type of trait to look for on the target (e.g. 'Armor' , 'Defense')
 * @returns {Number} The numeric value of the corresponding targetTrait, or 'defaultValue'
 */
function getExtraProtection(attackerTraits, targetDefenses, protection) {
  if (!attackerTraits) return 0;
  let result = 0;
  for (const atktrait of attackerTraits) {
    if (atktrait.endsWith('Damage')) {
      const deftrait = atktrait.slice(0, -6) + protection;
      // TODO - where do we get the actual number from?
      if (Object.hasOwn(targetDefenses, deftrait)) {
        if (CONFIG.debug.torgtest) console.debug(`EXTRA DEFENSE: ${deftrait} vs ${atktrait}`)
        result += targetDefenses[deftrait] ?? 0;
      }
    }
  }
  return result;
}

/**
 * Should this effect be transferred to the target on a successful attack?
 * @param {TorgActiveEffect} effect 
 * @param {TorgTest} test The overall test
 * @param {TestTarget | undefined} target The internal test.target
 * @return {Boolean}
 */
function appliesToTest(effect, test, target) {
  if (effect.disabled) return false;
  if (effect.system.transferOnOutcome || effect.system.applyOnOutcome) {
    // Check if the test had the outcome that this AE requires.
    const result = test.result;
    let match = null;
    switch (effect.system.transferOnOutcome || effect.system.applyOnOutcome) {
      case 'anySuccess': match = result >= TestResult.STANDARD; break;
      case 'anyFailure': match = result < TestResult.STANDARD; break;
      case 'mishap': match = result === TestResult.MISHAP; break;
      case 'failure': match = result === TestResult.FAILURE; break;
      case 'standard': match = result === TestResult.STANDARD; break;
      case 'good': match = result === TestResult.GOOD; break;
      case 'outstanding': match = result === TestResult.OUTSTANDING; break;
      default:
        console.warn(`Ignoring unknown transferOnOutcome value: '${effect.system.transferOnOutcome || effect.system.appliesOnOutcome}'`);
    }
    if (match !== null) {
      if (effect.system.transferOnOutcome) return match;  // Ignores other traits
      if (match === false) return false;  // Not transferred, and not a matching outcome
    }
  }
  // These are irrelevant if this effect is going to be transferred to the target.
  if (!testTraits(effect.system.applyIfAttackTrait, effect.system.applyIfAttackTraitCombine, test.attackTraits, test.skillName)) return false;
  if (!testTraits(effect.system.applyIfDefendTrait, effect.system.applyIfDefendTraitCombine, target?.defenseTraits, test.skillName)) return false;
  // Not transferred, but might affect the result. (e.g. 'test.damage' or 'test.weaponAP')
  return effect.system.changes.find(change => change.key.startsWith('test.'));
}


/**
 * Return true if testTraits contains at least one of the entries in actualTraits
 * @param {Set<String>} ifTraits list of traits to look for (returns true if empty)
 * @param {Array<String>} actualTraits list of traits on Actor (returns false if empty)
 * @return {Boolean}
 */
function testTraits(ifTraits, combiner, actualTraits, actualSkill) {
  if (!ifTraits?.size) return true;
  if (!actualTraits?.length) return false;
  switch (combiner) {
    case 'or':
      return ifTraits.has(actualSkill) || actualTraits.find(trait => ifTraits.has(trait));
    case 'not':
      return !(ifTraits.has(actualSkill) || actualTraits.find(trait => ifTraits.has(trait)));
    case 'and': {
      const required = combiner === 'or' ? 1 : ifTraits.length;
      let found = 0;
      if (ifTraits.has(actualSkill)) found++;
      found += actualTraits.filter(trait => ifTraits.has(trait)).length;
      return found === required;
    }
    default:
      return false;
  }
}
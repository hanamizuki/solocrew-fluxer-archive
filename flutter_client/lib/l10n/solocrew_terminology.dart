// SPDX-License-Identifier: AGPL-3.0-or-later

part of 'solocrew_localizations.dart';

/// Guild terminology in the messages that refer to a user's crew.
mixin SoloCrewTerminology on FluxerLocalizations {
  String _crewText(String text) {
    String localized = text;
    final String locale = localeName.replaceAll('_', '-');
    final String language = locale.split('-').first;
    final Map<String, String>? terms =
        _crewTerms[locale] ?? _crewTerms[language == 'nb' ? 'no' : language];
    if (terms != null) {
      final RegExp pattern = _localizedCrewPatterns.putIfAbsent(
        terms,
        () => RegExp(
          terms.keys
              .map((String word) {
                final String escaped = RegExp.escape(word);
                return word.contains(' ')
                    ? '$_crewPhraseBoundary$escaped'
                    : escaped;
              })
              .join('|'),
          caseSensitive: false,
          unicode: true,
        ),
      );
      localized = text.replaceAllMapped(pattern, (Match match) {
        final String original = match.group(0)!;
        return _matchCrewCase(
          original,
          terms[original.toLowerCase()] ?? original,
        );
      });
    }
    final String crew = localeName == 'zh_Hant' ? '團隊' : '团队';
    return localized
        .replaceAllMapped(_englishCrewTerm, (Match match) {
          final String original = match.group(0)!;
          final String replacement = original.toLowerCase().endsWith('ies')
              ? 'crews'
              : 'crew';
          return _matchCrewCase(original, replacement);
        })
        .replaceAll(_chineseCrewTerm, crew);
  }

  // Render with markers first so names, permissions and other values stay verbatim.
  String _crewWithArguments(
    String Function(List<String>) message,
    List<String> values,
  ) =>
      _crewText(
        message(
          List<String>.generate(
            values.length,
            (int index) => '\u{E000}$index\u{E001}',
          ),
        ),
      ).replaceAllMapped(_crewArgument, (Match match) {
        return values[int.parse(match.group(1)!)];
      });

  @override
  String get addGuildCreateAnimatedIconUnsupported =>
      _crewText(super.addGuildCreateAnimatedIconUnsupported);

  @override
  String get addGuildCreateClaimDescription =>
      _crewText(super.addGuildCreateClaimDescription);

  @override
  String get addGuildCreateCommunity =>
      _crewText(super.addGuildCreateCommunity);

  @override
  String get addGuildCreateDescription =>
      _crewText(super.addGuildCreateDescription);

  @override
  String get addGuildCreateFailed => _crewText(super.addGuildCreateFailed);

  @override
  String get addGuildCreateGuidelinesBefore =>
      _crewText(super.addGuildCreateGuidelinesBefore);

  @override
  String get addGuildCreateIconLabel =>
      _crewText(super.addGuildCreateIconLabel);

  @override
  String get addGuildCreateNameLabel =>
      _crewText(super.addGuildCreateNameLabel);

  @override
  String get addGuildCreateSingleCommunityBlocked =>
      _crewText(super.addGuildCreateSingleCommunityBlocked);

  @override
  String get addGuildCreateSubmit => _crewText(super.addGuildCreateSubmit);

  @override
  String get addGuildCreateTitle => _crewText(super.addGuildCreateTitle);

  @override
  String get addGuildCreateVerifyDescription =>
      _crewText(super.addGuildCreateVerifyDescription);

  @override
  String get addGuildImportDescription =>
      _crewText(super.addGuildImportDescription);

  @override
  String get addGuildImportFetchFailed =>
      _crewText(super.addGuildImportFetchFailed);

  @override
  String get addGuildImportTemplateInvalid =>
      _crewText(super.addGuildImportTemplateInvalid);

  @override
  String get addGuildJoinCommunity => _crewText(super.addGuildJoinCommunity);

  @override
  String get addGuildJoinDescription =>
      _crewText(super.addGuildJoinDescription);

  @override
  String get addGuildJoinSubmit => _crewText(super.addGuildJoinSubmit);

  @override
  String get addGuildJoinTitle => _crewText(super.addGuildJoinTitle);

  @override
  String get addGuildModalLandingDescription =>
      _crewText(super.addGuildModalLandingDescription);

  @override
  String get addGuildModalTitle => _crewText(super.addGuildModalTitle);

  @override
  String get advancedSettingHideMutedChannelsDescription =>
      _crewText(super.advancedSettingHideMutedChannelsDescription);

  @override
  String get advancedSettingShowHelpButtonDescription =>
      _crewText(super.advancedSettingShowHelpButtonDescription);

  @override
  String get advancedSettingVoiceChannelJoinBehaviorDescription =>
      _crewText(super.advancedSettingVoiceChannelJoinBehaviorDescription);

  @override
  String get applicationsPublicBotDescription =>
      _crewText(super.applicationsPublicBotDescription);

  @override
  String get auditLogActionGuildUpdate =>
      _crewText(super.auditLogActionGuildUpdate);

  @override
  String get auditLogActionMemberKick =>
      _crewText(super.auditLogActionMemberKick);

  @override
  String get auditLogChangeAllowedEmojiCloning =>
      _crewText(super.auditLogChangeAllowedEmojiCloning);

  @override
  String get auditLogChangeAllowedStickerCloning =>
      _crewText(super.auditLogChangeAllowedStickerCloning);

  @override
  String get auditLogChangeHidOwnerCrown =>
      _crewText(super.auditLogChangeHidOwnerCrown);

  @override
  String auditLogChangeRenamedCommunity(String name) => _crewWithArguments(
    (List<String> marks) => super.auditLogChangeRenamedCommunity(marks[0]),
    <String>[name],
  );

  @override
  String get auditLogChangeShowedOwnerCrown =>
      _crewText(super.auditLogChangeShowedOwnerCrown);

  @override
  String get auditLogChangeStoppedEmojiCloning =>
      _crewText(super.auditLogChangeStoppedEmojiCloning);

  @override
  String get auditLogChangeStoppedStickerCloning =>
      _crewText(super.auditLogChangeStoppedStickerCloning);

  @override
  String get auditLogChangeUpdatedCommunityIcon =>
      _crewText(super.auditLogChangeUpdatedCommunityIcon);

  @override
  String auditLogSummaryGuildUpdate(String actor) => _crewWithArguments(
    (List<String> marks) => super.auditLogSummaryGuildUpdate(marks[0]),
    <String>[actor],
  );

  @override
  String get authorizedAppsScopeBot => _crewText(super.authorizedAppsScopeBot);

  @override
  String get authorizedAppsScopeGuilds =>
      _crewText(super.authorizedAppsScopeGuilds);

  @override
  String get channelComposerBarrierAccountTooNew =>
      _crewText(super.channelComposerBarrierAccountTooNew);

  @override
  String get channelComposerBarrierGuildSendDisabled =>
      _crewText(super.channelComposerBarrierGuildSendDisabled);

  @override
  String get channelComposerBarrierNotMemberLongEnough =>
      _crewText(super.channelComposerBarrierNotMemberLongEnough);

  @override
  String get channelComposerBarrierUnclaimedAccount =>
      _crewText(super.channelComposerBarrierUnclaimedAccount);

  @override
  String get channelComposerBarrierUnverifiedEmail =>
      _crewText(super.channelComposerBarrierUnverifiedEmail);

  @override
  String get channelDetailsMembersEmptyBody =>
      _crewText(super.channelDetailsMembersEmptyBody);

  @override
  String get channelDetailsSearchScopeAllCommunities =>
      _crewText(super.channelDetailsSearchScopeAllCommunities);

  @override
  String get channelDetailsSearchScopeAllCommunitiesDescription =>
      _crewText(super.channelDetailsSearchScopeAllCommunitiesDescription);

  @override
  String get channelDetailsSearchScopeAllDmsAndCommunities =>
      _crewText(super.channelDetailsSearchScopeAllDmsAndCommunities);

  @override
  String get channelDetailsSearchScopeAllDmsAndCommunitiesDescription =>
      _crewText(super.channelDetailsSearchScopeAllDmsAndCommunitiesDescription);

  @override
  String get channelDetailsSearchScopeCurrentCommunity =>
      _crewText(super.channelDetailsSearchScopeCurrentCommunity);

  @override
  String get channelDetailsSearchScopeCurrentCommunityDescription =>
      _crewText(super.channelDetailsSearchScopeCurrentCommunityDescription);

  @override
  String get channelDetailsSearchScopeOpenDmsAndCommunities =>
      _crewText(super.channelDetailsSearchScopeOpenDmsAndCommunities);

  @override
  String get channelDetailsSearchScopeOpenDmsAndCommunitiesDescription =>
      _crewText(
        super.channelDetailsSearchScopeOpenDmsAndCommunitiesDescription,
      );

  @override
  String get channelFollowBody => _crewText(super.channelFollowBody);

  @override
  String get channelFollowCommunity => _crewText(super.channelFollowCommunity);

  @override
  String get channelFollowEmpty => _crewText(super.channelFollowEmpty);

  @override
  String get channelFollowHiddenHint =>
      _crewText(super.channelFollowHiddenHint);

  @override
  String get channelSettingsAnnouncementChannelDescription =>
      _crewText(super.channelSettingsAnnouncementChannelDescription);

  @override
  String get channelSettingsMatureContentCommunityScope =>
      _crewText(super.channelSettingsMatureContentCommunityScope);

  @override
  String chatSendFailureDmRestricted(String settingsPath) => _crewWithArguments(
    (List<String> marks) => super.chatSendFailureDmRestricted(marks[0]),
    <String>[settingsPath],
  );

  @override
  String get communityContentWarningTitle =>
      _crewText(super.communityContentWarningTitle);

  @override
  String get communityDebug => _crewText(super.communityDebug);

  @override
  String get communityNicknameLabel => _crewText(super.communityNicknameLabel);

  @override
  String get communityTemporarilyUnavailable =>
      _crewText(super.communityTemporarilyUnavailable);

  @override
  String get composerCommandBanDescription =>
      _crewText(super.composerCommandBanDescription);

  @override
  String get composerCommandKickDescription =>
      _crewText(super.composerCommandKickDescription);

  @override
  String get composerCommandNickDescription =>
      _crewText(super.composerCommandNickDescription);

  @override
  String composerCommandNicknameChanged(
    String previousNickname,
    String newNickname,
  ) => _crewWithArguments(
    (List<String> marks) =>
        super.composerCommandNicknameChanged(marks[0], marks[1]),
    <String>[previousNickname, newNickname],
  );

  @override
  String get connectionVisibilityCommunityMembers =>
      _crewText(super.connectionVisibilityCommunityMembers);

  @override
  String get connectionVisibilityCommunityMembersDesc =>
      _crewText(super.connectionVisibilityCommunityMembersDesc);

  @override
  String get crosspostCommunityTitle =>
      _crewText(super.crosspostCommunityTitle);

  @override
  String get crosspostGoToCommunity => _crewText(super.crosspostGoToCommunity);

  @override
  String get crosspostJoinCommunity => _crewText(super.crosspostJoinCommunity);

  @override
  String get crosspostSourceFailed => _crewText(super.crosspostSourceFailed);

  @override
  String get dangerZoneDeleteMessagesHint =>
      _crewText(super.dangerZoneDeleteMessagesHint);

  @override
  String get dangerZoneDeleteOwnedCommunitiesHelp =>
      _crewText(super.dangerZoneDeleteOwnedCommunitiesHelp);

  @override
  String get dangerZoneDeleteOwnsCommunitiesList =>
      _crewText(super.dangerZoneDeleteOwnsCommunitiesList);

  @override
  String get discoveryCommunities => _crewText(super.discoveryCommunities);

  @override
  String get discoveryExplorePublicCommunities =>
      _crewText(super.discoveryExplorePublicCommunities);

  @override
  String get discoveryJoinCommunity => _crewText(super.discoveryJoinCommunity);

  @override
  String get discoveryJoinErrorBannedMessage =>
      _crewText(super.discoveryJoinErrorBannedMessage);

  @override
  String get discoveryJoinErrorBannedTitle =>
      _crewText(super.discoveryJoinErrorBannedTitle);

  @override
  String get discoveryJoinErrorFullMessage =>
      _crewText(super.discoveryJoinErrorFullMessage);

  @override
  String get discoveryJoinErrorFullTitle =>
      _crewText(super.discoveryJoinErrorFullTitle);

  @override
  String get discoveryJoinErrorGenericTitle =>
      _crewText(super.discoveryJoinErrorGenericTitle);

  @override
  String get discoveryJoinErrorMaxGuildsMessage =>
      _crewText(super.discoveryJoinErrorMaxGuildsMessage);

  @override
  String get discoveryJoinErrorMaxGuildsTitle =>
      _crewText(super.discoveryJoinErrorMaxGuildsTitle);

  @override
  String get discoveryJoinErrorNotAvailableMessage =>
      _crewText(super.discoveryJoinErrorNotAvailableMessage);

  @override
  String get discoveryJoinErrorNotAvailableTitle =>
      _crewText(super.discoveryJoinErrorNotAvailableTitle);

  @override
  String get discoveryListingSubheading =>
      _crewText(super.discoveryListingSubheading);

  @override
  String get discoveryNoCommunitiesMatch =>
      _crewText(super.discoveryNoCommunitiesMatch);

  @override
  String get discoveryOpenCommunity => _crewText(super.discoveryOpenCommunity);

  @override
  String get discoveryPublicCommunity =>
      _crewText(super.discoveryPublicCommunity);

  @override
  String get discoverySearchCommunities =>
      _crewText(super.discoverySearchCommunities);

  @override
  String get dmErrorCannotMessageMessage =>
      _crewText(super.dmErrorCannotMessageMessage);

  @override
  String dmInviteSentFor(String communityName) => _crewWithArguments(
    (List<String> marks) => super.dmInviteSentFor(marks[0]),
    <String>[communityName],
  );

  @override
  String get dmInviteToCommunity => _crewText(super.dmInviteToCommunity);

  @override
  String get embedInviteGoTo => _crewText(super.embedInviteGoTo);

  @override
  String get embedInviteJoin => _crewText(super.embedInviteJoin);

  @override
  String get embedInvitePaused => _crewText(super.embedInvitePaused);

  @override
  String embedInvitePausedRaid(String productName) => _crewWithArguments(
    (List<String> marks) => super.embedInvitePausedRaid(marks[0]),
    <String>[productName],
  );

  @override
  String get emojiInfoCustomGuildDescription =>
      _crewText(super.emojiInfoCustomGuildDescription);

  @override
  String get emojiInfoCustomInviteRequiredDescription =>
      _crewText(super.emojiInfoCustomInviteRequiredDescription);

  @override
  String get emojiInfoCustomUnknownDescription =>
      _crewText(super.emojiInfoCustomUnknownDescription);

  @override
  String get emojiInfoFromHeader => _crewText(super.emojiInfoFromHeader);

  @override
  String get emojiInfoPrivateCommunity =>
      _crewText(super.emojiInfoPrivateCommunity);

  @override
  String get emojiInfoVerifiedCommunity =>
      _crewText(super.emojiInfoVerifiedCommunity);

  @override
  String emojiPlutoniumUpsellCommunity(int count) =>
      _crewText(super.emojiPlutoniumUpsellCommunity(count));

  @override
  String emojiPlutoniumUpsellText(String emojiCount, String communityCount) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.emojiPlutoniumUpsellText(marks[0], marks[1]),
        <String>[emojiCount, communityCount],
      );

  @override
  String get entranceSoundScopeGlobal =>
      _crewText(super.entranceSoundScopeGlobal);

  @override
  String get entranceSoundScopeGlobalDescription =>
      _crewText(super.entranceSoundScopeGlobalDescription);

  @override
  String get entranceSoundScopeGuildDescription =>
      _crewText(super.entranceSoundScopeGuildDescription);

  @override
  String get entranceSoundScopeGuilds =>
      _crewText(super.entranceSoundScopeGuilds);

  @override
  String get entranceSoundScopeGuildsDescription =>
      _crewText(super.entranceSoundScopeGuildsDescription);

  @override
  String get errorTwoFactorRequiredMessage =>
      _crewText(super.errorTwoFactorRequiredMessage);

  @override
  String get forumSearchIndexing => _crewText(super.forumSearchIndexing);

  @override
  String get forwardDestinationGuildSendDisabled =>
      _crewText(super.forwardDestinationGuildSendDisabled);

  @override
  String get forwardDestinationTimedOut =>
      _crewText(super.forwardDestinationTimedOut);

  @override
  String get guildBulkCommunityNotificationSettings =>
      _crewText(super.guildBulkCommunityNotificationSettings);

  @override
  String get guildBulkCommunityPrivacySettings =>
      _crewText(super.guildBulkCommunityPrivacySettings);

  @override
  String get guildBulkMuteCommunities =>
      _crewText(super.guildBulkMuteCommunities);

  @override
  String get guildBulkUnmuteCommunities =>
      _crewText(super.guildBulkUnmuteCommunities);

  @override
  String get guildMembersCommunityOwner =>
      _crewText(super.guildMembersCommunityOwner);

  @override
  String get guildMembersJoinSourceCreator =>
      _crewText(super.guildMembersJoinSourceCreator);

  @override
  String get guildMenuCommunitySettings =>
      _crewText(super.guildMenuCommunitySettings);

  @override
  String get guildMenuCopyCommunityId =>
      _crewText(super.guildMenuCopyCommunityId);

  @override
  String get guildMenuDebugCommunity =>
      _crewText(super.guildMenuDebugCommunity);

  @override
  String get guildMenuEditCommunityProfile =>
      _crewText(super.guildMenuEditCommunityProfile);

  @override
  String get guildMenuMuteCommunity => _crewText(super.guildMenuMuteCommunity);

  @override
  String get guildMenuReportCommunity =>
      _crewText(super.guildMenuReportCommunity);

  @override
  String get guildMenuUnmuteCommunity =>
      _crewText(super.guildMenuUnmuteCommunity);

  @override
  String get guildNavbarAddCommunity =>
      _crewText(super.guildNavbarAddCommunity);

  @override
  String get guildNavbarAnnouncementChannelDescription =>
      _crewText(super.guildNavbarAnnouncementChannelDescription);

  @override
  String get guildNavbarCreateInviteMaxInvites =>
      _crewText(super.guildNavbarCreateInviteMaxInvites);

  @override
  String get guildNavbarDeleteMyMessagesTitle =>
      _crewText(super.guildNavbarDeleteMyMessagesTitle);

  @override
  String get guildNavbarExploreDiscoverableCommunities =>
      _crewText(super.guildNavbarExploreDiscoverableCommunities);

  @override
  String guildNavbarInviteFriendsTo(String communityName) => _crewWithArguments(
    (List<String> marks) => super.guildNavbarInviteFriendsTo(marks[0]),
    <String>[communityName],
  );

  @override
  String get guildNavbarInvitesPaused =>
      _crewText(super.guildNavbarInvitesPaused);

  @override
  String get guildNavbarLeaveCommunityConfirm =>
      _crewText(super.guildNavbarLeaveCommunityConfirm);

  @override
  String get guildNavbarLeaveCommunityDescription =>
      _crewText(super.guildNavbarLeaveCommunityDescription);

  @override
  String get guildNavbarLeaveCommunityTitle =>
      _crewText(super.guildNavbarLeaveCommunityTitle);

  @override
  String get guildNotFoundDescription =>
      _crewText(super.guildNotFoundDescription);

  @override
  String get guildNotFoundTitle => _crewText(super.guildNotFoundTitle);

  @override
  String get guildSettingsAnimatedBannerRequiresFeature =>
      _crewText(super.guildSettingsAnimatedBannerRequiresFeature);

  @override
  String get guildSettingsAnimatedIconRequiresFeature =>
      _crewText(super.guildSettingsAnimatedIconRequiresFeature);

  @override
  String get guildSettingsAuditLogDescription =>
      _crewText(super.guildSettingsAuditLogDescription);

  @override
  String get guildSettingsAuditLogEmptyDescription =>
      _crewText(super.guildSettingsAuditLogEmptyDescription);

  @override
  String get guildSettingsCategoryCommunity =>
      _crewText(super.guildSettingsCategoryCommunity);

  @override
  String get guildSettingsCloneEmojiDescription =>
      _crewText(super.guildSettingsCloneEmojiDescription);

  @override
  String get guildSettingsCloneStickerDescription =>
      _crewText(super.guildSettingsCloneStickerDescription);

  @override
  String get guildSettingsCommunityDeleted =>
      _crewText(super.guildSettingsCommunityDeleted);

  @override
  String get guildSettingsCommunitySettings =>
      _crewText(super.guildSettingsCommunitySettings);

  @override
  String get guildSettingsContentFilterAllDescription =>
      _crewText(super.guildSettingsContentFilterAllDescription);

  @override
  String get guildSettingsContentFilterNoRoleDescription =>
      _crewText(super.guildSettingsContentFilterNoRoleDescription);

  @override
  String get guildSettingsContentFilterOffDescription =>
      _crewText(super.guildSettingsContentFilterOffDescription);

  @override
  String get guildSettingsDeleteCommunity =>
      _crewText(super.guildSettingsDeleteCommunity);

  @override
  String get guildSettingsDeleteCommunityConfirm =>
      _crewText(super.guildSettingsDeleteCommunityConfirm);

  @override
  String get guildSettingsDeleteCommunityFailed =>
      _crewText(super.guildSettingsDeleteCommunityFailed);

  @override
  String get guildSettingsDiscoveryApprovedInfo =>
      _crewText(super.guildSettingsDiscoveryApprovedInfo);

  @override
  String get guildSettingsDiscoveryCategoryHelp =>
      _crewText(super.guildSettingsDiscoveryCategoryHelp);

  @override
  String get guildSettingsDiscoveryDescription =>
      _crewText(super.guildSettingsDiscoveryDescription);

  @override
  String get guildSettingsDiscoveryDescriptionPlaceholder =>
      _crewText(super.guildSettingsDiscoveryDescriptionPlaceholder);

  @override
  String guildSettingsDiscoveryNotEligible(int count) =>
      _crewText(super.guildSettingsDiscoveryNotEligible(count));

  @override
  String get guildSettingsDiscoveryPendingInfo =>
      _crewText(super.guildSettingsDiscoveryPendingInfo);

  @override
  String get guildSettingsDiscoveryPrimaryLanguageHelp =>
      _crewText(super.guildSettingsDiscoveryPrimaryLanguageHelp);

  @override
  String guildSettingsDiscoveryTagsHelp(int maxTags) =>
      _crewText(super.guildSettingsDiscoveryTagsHelp(maxTags));

  @override
  String get guildSettingsFollowedChannelsDescription =>
      _crewText(super.guildSettingsFollowedChannelsDescription);

  @override
  String get guildSettingsInvitesDescription =>
      _crewText(super.guildSettingsInvitesDescription);

  @override
  String get guildSettingsInvitesEmptyDescription =>
      _crewText(super.guildSettingsInvitesEmptyDescription);

  @override
  String get guildSettingsInvitesEnableConfirmDescription =>
      _crewText(super.guildSettingsInvitesEnableConfirmDescription);

  @override
  String get guildSettingsInvitesEnableForCommunityTitle =>
      _crewText(super.guildSettingsInvitesEnableForCommunityTitle);

  @override
  String get guildSettingsInvitesPauseForCommunityTitle =>
      _crewText(super.guildSettingsInvitesPauseForCommunityTitle);

  @override
  String get guildSettingsInvitesPausedForCommunity =>
      _crewText(super.guildSettingsInvitesPausedForCommunity);

  @override
  String get guildSettingsModerationContentFilterDiscoveryNote =>
      _crewText(super.guildSettingsModerationContentFilterDiscoveryNote);

  @override
  String get guildSettingsModerationMatureToggleDescription =>
      _crewText(super.guildSettingsModerationMatureToggleDescription);

  @override
  String get guildSettingsModerationVerificationDescription =>
      _crewText(super.guildSettingsModerationVerificationDescription);

  @override
  String get guildSettingsModerationVerificationDiscoveryNote =>
      _crewText(super.guildSettingsModerationVerificationDiscoveryNote);

  @override
  String get guildSettingsModerationVerificationRolesBypass =>
      _crewText(super.guildSettingsModerationVerificationRolesBypass);

  @override
  String get guildSettingsOverviewDetachedBannerHint =>
      _crewText(super.guildSettingsOverviewDetachedBannerHint);

  @override
  String get guildSettingsOverviewHideOwnerCrown =>
      _crewText(super.guildSettingsOverviewHideOwnerCrown);

  @override
  String get guildSettingsOverviewHideOwnerCrownHint =>
      _crewText(super.guildSettingsOverviewHideOwnerCrownHint);

  @override
  String get guildSettingsOverviewNameHint =>
      _crewText(super.guildSettingsOverviewNameHint);

  @override
  String get guildSettingsOverviewNoCommunityBanner =>
      _crewText(super.guildSettingsOverviewNoCommunityBanner);

  @override
  String get guildSettingsOverviewNotificationsLargeGuild =>
      _crewText(super.guildSettingsOverviewNotificationsLargeGuild);

  @override
  String get guildSettingsOverviewOwnerCrownDescription =>
      _crewText(super.guildSettingsOverviewOwnerCrownDescription);

  @override
  String get guildSettingsOverviewOwnerCrownTitle =>
      _crewText(super.guildSettingsOverviewOwnerCrownTitle);

  @override
  String guildSettingsRevokeBanDescription(String displayName) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.guildSettingsRevokeBanDescription(marks[0]),
        <String>[displayName],
      );

  @override
  String get guildSettingsTitle => _crewText(super.guildSettingsTitle);

  @override
  String get guildSettingsVerificationHighDescription =>
      _crewText(super.guildSettingsVerificationHighDescription);

  @override
  String get guildSettingsWebhooksDescription =>
      _crewText(super.guildSettingsWebhooksDescription);

  @override
  String guildSettingsWebhooksEmptyDescription(String channelSettingsPath) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.guildSettingsWebhooksEmptyDescription(marks[0]),
        <String>[channelSettingsPath],
      );

  @override
  String guildSettingsWebhooksPermissionRequired(String permission) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.guildSettingsWebhooksPermissionRequired(marks[0]),
        <String>[permission],
      );

  @override
  String guildStaffOnlyAccessibleNagbar(
    String communityName,
    String productName,
  ) => _crewWithArguments(
    (List<String> marks) =>
        super.guildStaffOnlyAccessibleNagbar(marks[0], marks[1]),
    <String>[communityName, productName],
  );

  @override
  String guildUnavailableOutageTooltip(int count) =>
      _crewText(super.guildUnavailableOutageTooltip(count));

  @override
  String get guildVanityUrlDescription =>
      _crewText(super.guildVanityUrlDescription);

  @override
  String get guildVanityUrlHint => _crewText(super.guildVanityUrlHint);

  @override
  String get inviteAcceptGoToButton => _crewText(super.inviteAcceptGoToButton);

  @override
  String get inviteAcceptInvitesPausedTryAgain =>
      _crewText(super.inviteAcceptInvitesPausedTryAgain);

  @override
  String get inviteAcceptJoinButton => _crewText(super.inviteAcceptJoinButton);

  @override
  String inviteAcceptRaidInvitesPaused(String productName) =>
      _crewWithArguments(
        (List<String> marks) => super.inviteAcceptRaidInvitesPaused(marks[0]),
        <String>[productName],
      );

  @override
  String get inviteAcceptTitle => _crewText(super.inviteAcceptTitle);

  @override
  String get inviteErrorAtCapacityMessage =>
      _crewText(super.inviteErrorAtCapacityMessage);

  @override
  String get inviteErrorAtCapacityTitle =>
      _crewText(super.inviteErrorAtCapacityTitle);

  @override
  String get inviteErrorBannedMessage =>
      _crewText(super.inviteErrorBannedMessage);

  @override
  String get inviteErrorIpBannedMessage =>
      _crewText(super.inviteErrorIpBannedMessage);

  @override
  String get inviteErrorPausedMessage =>
      _crewText(super.inviteErrorPausedMessage);

  @override
  String get inviteJoinFailedTitle => _crewText(super.inviteJoinFailedTitle);

  @override
  String get keybindActionCreateOrJoinCommunity =>
      _crewText(super.keybindActionCreateOrJoinCommunity);

  @override
  String get keybindActionGoToEighthCommunity =>
      _crewText(super.keybindActionGoToEighthCommunity);

  @override
  String get keybindActionGoToFifthCommunity =>
      _crewText(super.keybindActionGoToFifthCommunity);

  @override
  String get keybindActionGoToFirstCommunity =>
      _crewText(super.keybindActionGoToFirstCommunity);

  @override
  String get keybindActionGoToFourthCommunity =>
      _crewText(super.keybindActionGoToFourthCommunity);

  @override
  String get keybindActionGoToSecondCommunity =>
      _crewText(super.keybindActionGoToSecondCommunity);

  @override
  String get keybindActionGoToSeventhCommunity =>
      _crewText(super.keybindActionGoToSeventhCommunity);

  @override
  String get keybindActionGoToSixthCommunity =>
      _crewText(super.keybindActionGoToSixthCommunity);

  @override
  String get keybindActionGoToThirdCommunity =>
      _crewText(super.keybindActionGoToThirdCommunity);

  @override
  String get keybindActionMarkCommunityRead =>
      _crewText(super.keybindActionMarkCommunityRead);

  @override
  String get keybindActionNextCommunityOrDms =>
      _crewText(super.keybindActionNextCommunityOrDms);

  @override
  String get keybindActionPreviousCommunityOrDms =>
      _crewText(super.keybindActionPreviousCommunityOrDms);

  @override
  String get keybindActionSwitchCommunities =>
      _crewText(super.keybindActionSwitchCommunities);

  @override
  String get keybindActionToggleLastGuildDms =>
      _crewText(super.keybindActionToggleLastGuildDms);

  @override
  String get leaveCommunityFailedMessage =>
      _crewText(super.leaveCommunityFailedMessage);

  @override
  String get leaveCommunityFailedTitle =>
      _crewText(super.leaveCommunityFailedTitle);

  @override
  String lookAndFeelCollapseDMsDescription(String productName) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.lookAndFeelCollapseDMsDescription(marks[0]),
        <String>[productName],
      );

  @override
  String get lookAndFeelGuildSidebarDescription =>
      _crewText(super.lookAndFeelGuildSidebarDescription);

  @override
  String get lookAndFeelGuildSidebarTitle =>
      _crewText(super.lookAndFeelGuildSidebarTitle);

  @override
  String get lookAndFeelOpenCommunitiesToLastChannelDescription =>
      _crewText(super.lookAndFeelOpenCommunitiesToLastChannelDescription);

  @override
  String get lookAndFeelOpenCommunitiesToLastChannelLabel =>
      _crewText(super.lookAndFeelOpenCommunitiesToLastChannelLabel);

  @override
  String get matureCommunityBody => _crewText(super.matureCommunityBody);

  @override
  String get matureCommunityTitle => _crewText(super.matureCommunityTitle);

  @override
  String get matureCommunityUnavailableBody =>
      _crewText(super.matureCommunityUnavailableBody);

  @override
  String get matureContentAppLockedBody =>
      _crewText(super.matureContentAppLockedBody);

  @override
  String matureContentIosWebOptInInstanceBody(String webAddress) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.matureContentIosWebOptInInstanceBody(marks[0]),
        <String>[webAddress],
      );

  @override
  String get memberListPermissionDeniedBody =>
      _crewText(super.memberListPermissionDeniedBody);

  @override
  String get memberListUnavailableBody =>
      _crewText(super.memberListUnavailableBody);

  @override
  String memberRolesNoRolesAvailableDescription(String rolesSettingsPath) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.memberRolesNoRolesAvailableDescription(marks[0]),
        <String>[rolesSettingsPath],
      );

  @override
  String get messagesMediaDefaultHideMutedChannelsApplyAllAction =>
      _crewText(super.messagesMediaDefaultHideMutedChannelsApplyAllAction);

  @override
  String get messagesMediaDefaultHideMutedChannelsDescription =>
      _crewText(super.messagesMediaDefaultHideMutedChannelsDescription);

  @override
  String get messagesMediaDefaultHideMutedChannelsDisableDescription =>
      _crewText(super.messagesMediaDefaultHideMutedChannelsDisableDescription);

  @override
  String get messagesMediaDefaultHideMutedChannelsEnableDescription =>
      _crewText(super.messagesMediaDefaultHideMutedChannelsEnableDescription);

  @override
  String get messagesMediaDefaultHideMutedChannelsNewOnlyAction =>
      _crewText(super.messagesMediaDefaultHideMutedChannelsNewOnlyAction);

  @override
  String get messagesMediaDefaultHideMutedChannelsShowAllAction =>
      _crewText(super.messagesMediaDefaultHideMutedChannelsShowAllAction);

  @override
  String get messagesMediaSidebarGroupDescription =>
      _crewText(super.messagesMediaSidebarGroupDescription);

  @override
  String get moderationKickFailed => _crewText(super.moderationKickFailed);

  @override
  String nagbarGuildMembershipCta(String communityName) => _crewWithArguments(
    (List<String> marks) => super.nagbarGuildMembershipCta(marks[0]),
    <String>[communityName],
  );

  @override
  String nagbarJoinCommunity(String communityName) => _crewWithArguments(
    (List<String> marks) => super.nagbarJoinCommunity(marks[0]),
    <String>[communityName],
  );

  @override
  String get notificationCommunitySettings =>
      _crewText(super.notificationCommunitySettings);

  @override
  String get notificationMuteDescription =>
      _crewText(super.notificationMuteDescription);

  @override
  String notificationMuteGuild(String guildName) => _crewWithArguments(
    (List<String> marks) => super.notificationMuteGuild(marks[0]),
    <String>[guildName],
  );

  @override
  String get notificationUseCommunityDefault =>
      _crewText(super.notificationUseCommunityDefault);

  @override
  String get notificationsEnableDesktopNotificationsDescription =>
      _crewText(super.notificationsEnableDesktopNotificationsDescription);

  @override
  String notificationsEnableNotificationsDescription(String productName) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.notificationsEnableNotificationsDescription(marks[0]),
        <String>[productName],
      );

  @override
  String get notificationsMentionIncludeGuilds =>
      _crewText(super.notificationsMentionIncludeGuilds);

  @override
  String get notificationsSoundMessage =>
      _crewText(super.notificationsSoundMessage);

  @override
  String get perGuildPremiumUpsellText =>
      _crewText(super.perGuildPremiumUpsellText);

  @override
  String get permissionCategoryCommunityWide =>
      _crewText(super.permissionCategoryCommunityWide);

  @override
  String get permissionKickMembers => _crewText(super.permissionKickMembers);

  @override
  String get permissionManageCommunity =>
      _crewText(super.permissionManageCommunity);

  @override
  String get permissionManageCommunityDescription =>
      _crewText(super.permissionManageCommunityDescription);

  @override
  String get permissionUseExternalEmojiDescription =>
      _crewText(super.permissionUseExternalEmojiDescription);

  @override
  String get permissionViewActivityLogDescription =>
      _crewText(super.permissionViewActivityLogDescription);

  @override
  String get permissionViewChannelMembersDescription =>
      _crewText(super.permissionViewChannelMembersDescription);

  @override
  String get premiumPerkCommunities => _crewText(super.premiumPerkCommunities);

  @override
  String get privacyBotDirectMessagesDescription =>
      _crewText(super.privacyBotDirectMessagesDescription);

  @override
  String get privacyDashboardDataDeletionDesc =>
      _crewText(super.privacyDashboardDataDeletionDesc);

  @override
  String get privacyDashboardDataRequestCommunitiesEmpty =>
      _crewText(super.privacyDashboardDataRequestCommunitiesEmpty);

  @override
  String get privacyDashboardDataRequestCommunitiesTitle =>
      _crewText(super.privacyDashboardDataRequestCommunitiesTitle);

  @override
  String get privacyDashboardDataRequestDeleteInaccessibleDesc =>
      _crewText(super.privacyDashboardDataRequestDeleteInaccessibleDesc);

  @override
  String get privacyDashboardDataRequestExportCustomDesc =>
      _crewText(super.privacyDashboardDataRequestExportCustomDesc);

  @override
  String get privacyDashboardDataRequestExportEverythingDesc =>
      _crewText(super.privacyDashboardDataRequestExportEverythingDesc);

  @override
  String get privacyDashboardDataRequestGuildFilterExclude =>
      _crewText(super.privacyDashboardDataRequestGuildFilterExclude);

  @override
  String get privacyDashboardDataRequestGuildFilterInclude =>
      _crewText(super.privacyDashboardDataRequestGuildFilterInclude);

  @override
  String get privacyDashboardDataRequestGuildFilterMode =>
      _crewText(super.privacyDashboardDataRequestGuildFilterMode);

  @override
  String get privacyDashboardDataRequestKindCommunities =>
      _crewText(super.privacyDashboardDataRequestKindCommunities);

  @override
  String get privacyDashboardDataRequestSummaryCommunities =>
      _crewText(super.privacyDashboardDataRequestSummaryCommunities);

  @override
  String get privacyDashboardDataRequestSummaryCommunitiesIncluded =>
      _crewText(super.privacyDashboardDataRequestSummaryCommunitiesIncluded);

  @override
  String privacyDashboardDataRequestSummaryGuildExclude(int count) =>
      _crewText(super.privacyDashboardDataRequestSummaryGuildExclude(count));

  @override
  String privacyDashboardDataRequestSummaryGuildInclude(int count) =>
      _crewText(super.privacyDashboardDataRequestSummaryGuildInclude(count));

  @override
  String get privacyDashboardDirectMessagesBots =>
      _crewText(super.privacyDashboardDirectMessagesBots);

  @override
  String get privacyDashboardDirectMessagesMembers =>
      _crewText(super.privacyDashboardDirectMessagesMembers);

  @override
  String get privacyDashboardDmConfirmAllowAll =>
      _crewText(super.privacyDashboardDmConfirmAllowAll);

  @override
  String get privacyDashboardDmConfirmAllowBotsDesc =>
      _crewText(super.privacyDashboardDmConfirmAllowBotsDesc);

  @override
  String get privacyDashboardDmConfirmAllowMembersDesc =>
      _crewText(super.privacyDashboardDmConfirmAllowMembersDesc);

  @override
  String get privacyDashboardDmConfirmAllowMembersTitle =>
      _crewText(super.privacyDashboardDmConfirmAllowMembersTitle);

  @override
  String get privacyDashboardDmConfirmBlockAll =>
      _crewText(super.privacyDashboardDmConfirmBlockAll);

  @override
  String get privacyDashboardDmConfirmBlockBotsDesc =>
      _crewText(super.privacyDashboardDmConfirmBlockBotsDesc);

  @override
  String get privacyDashboardDmConfirmBlockMembersDesc =>
      _crewText(super.privacyDashboardDmConfirmBlockMembersDesc);

  @override
  String get privacyDashboardDmConfirmBlockMembersTitle =>
      _crewText(super.privacyDashboardDmConfirmBlockMembersTitle);

  @override
  String get privacyDashboardDmConfirmPerCommunityHint =>
      _crewText(super.privacyDashboardDmConfirmPerCommunityHint);

  @override
  String get privacyDashboardFriendRequestsCommunityMembers =>
      _crewText(super.privacyDashboardFriendRequestsCommunityMembers);

  @override
  String get privacyDashboardProfilePrivacyAllCommunities =>
      _crewText(super.privacyDashboardProfilePrivacyAllCommunities);

  @override
  String get privacyDashboardProfilePrivacyAllCommunitiesDesc =>
      _crewText(super.privacyDashboardProfilePrivacyAllCommunitiesDesc);

  @override
  String get privacyDashboardProfilePrivacySmallCommunities =>
      _crewText(super.privacyDashboardProfilePrivacySmallCommunities);

  @override
  String get privacyDashboardProfilePrivacySmallCommunitiesDesc =>
      _crewText(super.privacyDashboardProfilePrivacySmallCommunitiesDesc);

  @override
  String get privacyDirectMessagesDescription =>
      _crewText(super.privacyDirectMessagesDescription);

  @override
  String get privacyMutualDmsDisabled =>
      _crewText(super.privacyMutualDmsDisabled);

  @override
  String get profileLocalTimePrivacyCommunityMembers =>
      _crewText(super.profileLocalTimePrivacyCommunityMembers);

  @override
  String get profileLocalTimePrivacyCommunityMembersDesc =>
      _crewText(super.profileLocalTimePrivacyCommunityMembersDesc);

  @override
  String get profileTypeGuildDescription =>
      _crewText(super.profileTypeGuildDescription);

  @override
  String get quickSwitcherSearchPlaceholder =>
      _crewText(super.quickSwitcherSearchPlaceholder);

  @override
  String get quickSwitcherSectionCommunities =>
      _crewText(super.quickSwitcherSectionCommunities);

  @override
  String get reportFlowAlreadyReportedCommunity =>
      _crewText(super.reportFlowAlreadyReportedCommunity);

  @override
  String get reportFlowSelectedCommunity =>
      _crewText(super.reportFlowSelectedCommunity);

  @override
  String get reportFlowTitleCommunity =>
      _crewText(super.reportFlowTitleCommunity);

  @override
  String get sensitiveContentGuildLabel =>
      _crewText(super.sensitiveContentGuildLabel);

  @override
  String get stickerPickerEmptyNoCommunitiesBody =>
      _crewText(super.stickerPickerEmptyNoCommunitiesBody);

  @override
  String stickerPlutoniumUpsellText(
    String stickerCount,
    String communityCount,
  ) => _crewWithArguments(
    (List<String> marks) =>
        super.stickerPlutoniumUpsellText(marks[0], marks[1]),
    <String>[stickerCount, communityCount],
  );

  @override
  String get storePlutoniumCompareCommunities =>
      _crewText(super.storePlutoniumCompareCommunities);

  @override
  String get storePlutoniumCompareCustomEmoji =>
      _crewText(super.storePlutoniumCompareCustomEmoji);

  @override
  String get storePlutoniumCompareProfile =>
      _crewText(super.storePlutoniumCompareProfile);

  @override
  String get storePlutoniumEmojiBody =>
      _crewText(super.storePlutoniumEmojiBody);

  @override
  String get storePlutoniumHighlightCommunityProfile =>
      _crewText(super.storePlutoniumHighlightCommunityProfile);

  @override
  String get storePlutoniumProfileBody =>
      _crewText(super.storePlutoniumProfileBody);

  @override
  String systemJoinGreatToSeeYouWelcomeIn(String username) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.systemJoinGreatToSeeYouWelcomeIn(marks[0]),
        <String>[username],
      );

  @override
  String systemJoinHeyWelcomeAboard(String username) => _crewWithArguments(
    (List<String> marks) => super.systemJoinHeyWelcomeAboard(marks[0]),
    <String>[username],
  );

  @override
  String get threadBrowserSearchIndexing =>
      _crewText(super.threadBrowserSearchIndexing);

  @override
  String get threadErrorMaxActiveThreads =>
      _crewText(super.threadErrorMaxActiveThreads);

  @override
  String get userProfileKick => _crewText(super.userProfileKick);

  @override
  String userProfileMutualCommunities(int count) =>
      _crewText(super.userProfileMutualCommunities(count));

  @override
  String get userProfileMutualCommunitiesTitle =>
      _crewText(super.userProfileMutualCommunitiesTitle);

  @override
  String get userProfileNoMutualCommunities =>
      _crewText(super.userProfileNoMutualCommunities);

  @override
  String get userProfileNoRolesInCommunity =>
      _crewText(super.userProfileNoRolesInCommunity);

  @override
  String get userProfileTimeoutSubmit =>
      _crewText(super.userProfileTimeoutSubmit);

  @override
  String userProfileTransferConfirmDescription(String username) =>
      _crewWithArguments(
        (List<String> marks) =>
            super.userProfileTransferConfirmDescription(marks[0]),
        <String>[username],
      );

  @override
  String get userProfileViewCommunityProfile =>
      _crewText(super.userProfileViewCommunityProfile);

  @override
  String get userTagCommunity => _crewText(super.userTagCommunity);

  @override
  String get voiceModerationUnknownMemberMessage =>
      _crewText(super.voiceModerationUnknownMemberMessage);

  @override
  String get voiceParticipantMenuCommunityDeafen =>
      _crewText(super.voiceParticipantMenuCommunityDeafen);

  @override
  String get voiceParticipantMenuCommunityMute =>
      _crewText(super.voiceParticipantMenuCommunityMute);

  @override
  String get voiceParticipantTooltipCommunityDeafened =>
      _crewText(super.voiceParticipantTooltipCommunityDeafened);

  @override
  String get voiceParticipantTooltipCommunityMuted =>
      _crewText(super.voiceParticipantTooltipCommunityMuted);
}

const String _crewPhraseBoundary = r'(?<![\p{L}\p{M}])';

final Map<Map<String, String>, RegExp> _localizedCrewPatterns =
    <Map<String, String>, RegExp>{};

String _matchCrewCase(String original, String replacement) {
  if (original == original.toUpperCase()) {
    return replacement.toUpperCase();
  }
  return original[0] == original[0].toUpperCase()
      ? '${replacement[0].toUpperCase()}${replacement.substring(1)}'
      : replacement;
}

final RegExp _englishCrewTerm = RegExp(
  r'\bcommunit(?:y|ies)\b(?![ -](?:guidelines|team)\b)',
  caseSensitive: false,
);
final RegExp _chineseCrewTerm = RegExp(
  '(?:社群|社区)(?![ 　]*(?:規範|规范|守則|守则|指南|準則|准则|團隊|团队))',
);
final RegExp _crewArgument = RegExp(r'\uE000([0-9]+)\uE001');

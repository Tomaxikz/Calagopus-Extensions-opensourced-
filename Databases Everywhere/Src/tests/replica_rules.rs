use com_tomaxikz_databaseseverywhere::{
    DatabaseProtocol,
    replica_rules::{
        AddPlan, CandidateFacts, Contents, MemberRole, ProxyFacts, ReplicaLimits, ReplicaRuleError,
        check_create_proxy, check_remove_member, plan_add_member,
    },
};

const LIMITS: ReplicaLimits = ReplicaLimits {
    max_proxies_per_server: 1,
    max_members_per_proxy: 3,
    allow_wipe_on_add: true,
    allow_cross_node_members: false,
};

struct Fixture {
    server: uuid::Uuid,
    node: uuid::Uuid,
}

impl Fixture {
    fn new() -> Self {
        Self {
            server: uuid::Uuid::new_v4(),
            node: uuid::Uuid::new_v4(),
        }
    }

    fn proxy(&self, member_count: usize, has_primary: bool) -> ProxyFacts {
        ProxyFacts {
            server_uuid: self.server,
            node_uuid: self.node,
            protocol: DatabaseProtocol::Postgres,
            member_count,
            has_primary,
            preview: false,
        }
    }

    fn preview_proxy(&self, member_count: usize, has_primary: bool) -> ProxyFacts {
        ProxyFacts {
            preview: true,
            ..self.proxy(member_count, has_primary)
        }
    }

    fn candidate(&self) -> CandidateFacts {
        CandidateFacts {
            server_uuid: self.server,
            node_uuid: self.node,
            protocol: DatabaseProtocol::Postgres,
            already_member: false,
            linked: true,
        }
    }
}

#[test]
fn a_replica_with_data_is_refused_without_the_wipe_flag() {
    let fixture = Fixture::new();
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(1, true),
        &fixture.candidate(),
        Contents::HasData,
        false,
    );
    assert_eq!(result, Err(ReplicaRuleError::WipeRequired));
}

#[test]
fn a_replica_with_data_is_wiped_only_when_the_flag_is_set() {
    let fixture = Fixture::new();
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(1, true),
        &fixture.candidate(),
        Contents::HasData,
        true,
    );
    assert_eq!(
        result,
        Ok(AddPlan {
            role: MemberRole::Replica,
            wipe: true
        })
    );
}

#[test]
fn an_empty_replica_is_never_wiped_even_when_the_client_asks() {
    let fixture = Fixture::new();
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(1, true),
        &fixture.candidate(),
        Contents::Empty,
        true,
    );
    assert_eq!(
        result,
        Ok(AddPlan {
            role: MemberRole::Replica,
            wipe: false
        })
    );
}

#[test]
fn the_first_member_becomes_primary_and_keeps_its_data() {
    let fixture = Fixture::new();
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(0, false),
        &fixture.candidate(),
        Contents::HasData,
        true,
    );
    assert_eq!(
        result,
        Ok(AddPlan {
            role: MemberRole::Primary,
            wipe: false
        })
    );
}

#[test]
fn wiping_is_refused_when_the_administrator_turned_it_off() {
    let fixture = Fixture::new();
    let limits = ReplicaLimits {
        allow_wipe_on_add: false,
        ..LIMITS
    };
    let result = plan_add_member(
        true,
        &limits,
        &fixture.proxy(1, true),
        &fixture.candidate(),
        Contents::HasData,
        true,
    );
    assert_eq!(result, Err(ReplicaRuleError::WipeNotAllowed));
}

#[test]
fn a_database_of_another_server_is_refused() {
    let fixture = Fixture::new();
    let candidate = CandidateFacts {
        server_uuid: uuid::Uuid::new_v4(),
        ..fixture.candidate()
    };
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(0, false),
        &candidate,
        Contents::Empty,
        false,
    );
    assert_eq!(result, Err(ReplicaRuleError::DatabaseOfAnotherServer));
}

#[test]
fn an_engine_mismatch_is_refused() {
    let fixture = Fixture::new();
    let candidate = CandidateFacts {
        protocol: DatabaseProtocol::Mysql,
        ..fixture.candidate()
    };
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(0, false),
        &candidate,
        Contents::Empty,
        false,
    );
    assert_eq!(
        result,
        Err(ReplicaRuleError::EngineMismatch {
            proxy: DatabaseProtocol::Postgres,
            database: DatabaseProtocol::Mysql,
        })
    );
}

#[test]
fn the_member_limit_is_enforced() {
    let fixture = Fixture::new();
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(3, true),
        &fixture.candidate(),
        Contents::Empty,
        false,
    );
    assert_eq!(result, Err(ReplicaRuleError::MemberLimitReached(3)));
}

#[test]
fn the_proxy_limit_is_enforced() {
    assert_eq!(
        check_create_proxy(true, &LIMITS, 1, true),
        Err(ReplicaRuleError::ProxyLimitReached(1))
    );
    assert_eq!(check_create_proxy(true, &LIMITS, 0, true), Ok(()));
}

#[test]
fn a_proxy_needs_databases_of_its_engine() {
    assert_eq!(
        check_create_proxy(true, &LIMITS, 0, false),
        Err(ReplicaRuleError::NoDatabasesForEngine)
    );
}

#[test]
fn nothing_is_allowed_while_replicas_are_turned_off() {
    let fixture = Fixture::new();
    assert_eq!(
        check_create_proxy(false, &LIMITS, 0, true),
        Err(ReplicaRuleError::Disabled)
    );
    assert_eq!(
        plan_add_member(
            false,
            &LIMITS,
            &fixture.proxy(0, false),
            &fixture.candidate(),
            Contents::Empty,
            false,
        ),
        Err(ReplicaRuleError::Disabled)
    );
}

#[test]
fn a_database_already_in_a_proxy_is_refused() {
    let fixture = Fixture::new();
    let candidate = CandidateFacts {
        already_member: true,
        ..fixture.candidate()
    };
    let result = plan_add_member(
        true,
        &LIMITS,
        &fixture.proxy(1, true),
        &candidate,
        Contents::Empty,
        false,
    );
    assert_eq!(result, Err(ReplicaRuleError::AlreadyMember));
}

#[test]
fn cross_node_members_follow_the_setting() {
    let fixture = Fixture::new();
    let candidate = CandidateFacts {
        node_uuid: uuid::Uuid::new_v4(),
        linked: true,
        ..fixture.candidate()
    };
    assert_eq!(
        plan_add_member(
            true,
            &LIMITS,
            &fixture.proxy(1, true),
            &candidate,
            Contents::Empty,
            false,
        ),
        Err(ReplicaRuleError::CrossNodeNotAllowed)
    );
    let limits = ReplicaLimits {
        allow_cross_node_members: true,
        ..LIMITS
    };
    assert!(
        plan_add_member(
            true,
            &limits,
            &fixture.proxy(1, true),
            &candidate,
            Contents::Empty,
            false,
        )
        .is_ok()
    );
}

#[test]
fn the_primary_cannot_be_removed_while_replicas_remain() {
    assert_eq!(
        check_remove_member(MemberRole::Primary, 2),
        Err(ReplicaRuleError::PrimaryHasReplicas)
    );
    assert_eq!(check_remove_member(MemberRole::Primary, 1), Ok(()));
    assert_eq!(check_remove_member(MemberRole::Replica, 3), Ok(()));
}

#[test]
fn a_cross_node_member_is_refused_without_a_confirmed_link() {
    let fixture = Fixture::new();
    let limits = ReplicaLimits {
        allow_cross_node_members: true,
        ..LIMITS
    };
    let candidate = CandidateFacts {
        node_uuid: uuid::Uuid::new_v4(),
        linked: false,
        ..fixture.candidate()
    };
    assert_eq!(
        plan_add_member(
            true,
            &limits,
            &fixture.proxy(1, true),
            &candidate,
            Contents::Empty,
            false,
        ),
        Err(ReplicaRuleError::CrossNodeNoLink)
    );
}

#[test]
fn a_preview_proxy_refuses_every_wipe() {
    let fixture = Fixture::new();
    for (contents, has_primary) in [
        (Contents::HasData, true),
        (Contents::Empty, true),
        (Contents::HasData, false),
    ] {
        assert_eq!(
            plan_add_member(
                true,
                &LIMITS,
                &fixture.preview_proxy(1, has_primary),
                &fixture.candidate(),
                contents,
                true,
            ),
            Err(ReplicaRuleError::PreviewCannotWipe),
            "{contents:?}, primary present: {has_primary}"
        );
    }
}

#[test]
fn a_preview_proxy_takes_only_empty_replicas_and_never_reports_a_wipe() {
    let fixture = Fixture::new();
    assert_eq!(
        plan_add_member(
            true,
            &LIMITS,
            &fixture.preview_proxy(1, true),
            &fixture.candidate(),
            Contents::HasData,
            false,
        ),
        Err(ReplicaRuleError::PreviewNeedsEmpty)
    );
    assert_eq!(
        plan_add_member(
            true,
            &LIMITS,
            &fixture.preview_proxy(1, true),
            &fixture.candidate(),
            Contents::Empty,
            false,
        ),
        Ok(AddPlan {
            role: MemberRole::Replica,
            wipe: false
        })
    );
}

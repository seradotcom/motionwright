use serde::Serialize;
use serde_json::{Value, json};

/// Stable error codes an agent can act on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    NotConnected,
    ServerOff,
    NotAllowed,
    NotFound,
    InvalidInput,
    InvalidProposal,
    SourceMismatch,
    StaleSource,
    TooLarge,
    TooManyPending,
    RateLimited,
    Unavailable,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BridgeError {
    pub code: ErrorCode,
    pub message: String,
    pub hint: Option<String>,
    pub details: Option<Value>,
}

impl BridgeError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            hint: None,
            details: None,
        }
    }

    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    pub fn details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidProposal, message)
    }

    pub fn io(error: std::io::Error) -> Self {
        // Paths stay out of agent-visible messages.
        Self::new(
            ErrorCode::Unavailable,
            format!(
                "The bridge folder could not be read or written ({}).",
                error.kind()
            ),
        )
        .hint("Open Motionwright, Settings, Agent, Studio as a server, and check that it is on.")
    }

    pub fn to_json(&self) -> Value {
        let mut value = json!({ "code": self.code, "message": self.message });
        if let Some(hint) = &self.hint {
            value["hint"] = json!(hint);
        }
        if let Some(details) = &self.details {
            value["details"] = details.clone();
        }
        value
    }
}

impl std::fmt::Display for BridgeError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for BridgeError {}

impl From<std::io::Error> for BridgeError {
    fn from(error: std::io::Error) -> Self {
        Self::io(error)
    }
}

pub type Result<T> = std::result::Result<T, BridgeError>;

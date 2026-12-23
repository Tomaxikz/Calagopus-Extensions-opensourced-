class ImporterError(Exception):
    pass


class JobAborted(Exception):
    pass


class PanelError(ImporterError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
